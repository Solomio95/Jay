/**
 * Tiny OpenAI Chat Completions client (no SDK). OPENAI_BASE_URL lets the ERP use an
 * OpenAI-compatible endpoint (or a local fake in tests).
 */

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type FunctionTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type CompletionRequest = { messages: ChatMessage[]; tools: FunctionTool[] };
export type CompletionResponse = { message: { content: string | null; tool_calls?: ToolCall[] }; finishReason: string };
export type Complete = (req: CompletionRequest) => Promise<CompletionResponse>;

export const DEFAULT_MODEL = "gpt-5-mini";

export class AssistantProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function assistantConfig() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  return {
    configured: Boolean(apiKey),
    apiKey,
    model: process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
  };
}

export function openAiComplete(fetchImpl: typeof fetch = fetch): Complete {
  const config = assistantConfig();
  return async ({ messages, tools }) => {
    if (!config.apiKey) throw new AssistantProviderError("OPENAI_API_KEY is not set");
    let res: Response;
    try {
      res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, messages, tools, tool_choice: "auto", max_completion_tokens: 4000 }),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      throw new AssistantProviderError(`Could not reach the AI provider: ${error instanceof Error ? error.message : error}`);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new AssistantProviderError(`AI provider answered ${res.status}: ${detail.slice(0, 300)}`, res.status);
    }
    const body = (await res.json()) as { choices?: { message: CompletionResponse["message"]; finish_reason: string }[] };
    const choice = body.choices?.[0];
    if (!choice) throw new AssistantProviderError("AI provider sent no answer");
    return { message: choice.message, finishReason: choice.finish_reason };
  };
}
