import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadAgentScope } from "@/lib/mcp/scope";
import { runAssistant } from "@/lib/assistant/run";
import { AssistantProviderError, assistantConfig, openAiComplete } from "@/lib/assistant/openai";
import { assistantRateLimiter } from "@/lib/assistant/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const bodySchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(40),
});

/** Only this many past turns are sent to the AI, to keep answers fast and cheap. */
const MAX_HISTORY = 20;

const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message } }, { status, headers });

export async function POST(request: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return fail(401, "UNAUTHORIZED", "Not authenticated");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, isActive: true, aiAccess: true },
  });
  if (!user?.isActive) return fail(401, "UNAUTHORIZED", "Not authenticated");
  if (!user.aiAccess) {
    return fail(403, "AI_ACCESS_OFF", "AI access is off for your account. Ask an admin to switch it on in Settings → AI Access.");
  }
  if (!assistantConfig().configured) {
    return fail(503, "ASSISTANT_NOT_CONFIGURED", "The assistant isn't set up yet. An admin needs to add an OpenAI API key on the server.");
  }

  let body: z.infer<typeof bodySchema>;
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) return fail(400, "VALIDATION_ERROR", "Messages are missing or too long.");
    body = parsed.data;
  } catch {
    return fail(400, "INVALID_JSON", "Request body is not valid JSON");
  }
  const history = body.messages.slice(-MAX_HISTORY);
  if (history[history.length - 1].role !== "user") return fail(400, "VALIDATION_ERROR", "The last message must be a question.");

  const limit = assistantRateLimiter.check(user.id);
  if (!limit.allowed) {
    return fail(429, "RATE_LIMITED", `You've asked a lot of questions this hour. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }

  const scope = await loadAgentScope(user.id);
  if (!scope) return fail(401, "UNAUTHORIZED", "Not authenticated");

  try {
    const result = await runAssistant({ history, user, scope, complete: openAiComplete() });
    return Response.json({ data: result });
  } catch (error) {
    if (error instanceof AssistantProviderError) {
      console.error("Assistant provider error:", error.message);
      return fail(502, "AI_PROVIDER_ERROR", "The AI service didn't answer properly. Please try again in a moment.");
    }
    console.error("Assistant error:", error);
    return fail(500, "INTERNAL_ERROR", "Something went wrong answering that question.");
  }
}
