import { authenticateAgentRequest } from "@/lib/oauth/agent-auth";
import { corsPreflight, oauthJson } from "@/lib/oauth/http";

/** Who is this token for? Handy for checking a connection works. */
export async function GET(request: Request) {
  const result = await authenticateAgentRequest(request, { requiredScope: "erp.read" });
  if (!result.ok) return result.response;
  const { user, clientName, scopes } = result.agent;
  return oauthJson({
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    app: clientName,
    scope: scopes.join(" "),
  });
}

export const OPTIONS = corsPreflight;
