import { authenticateAgentRequest } from "@/lib/oauth/agent-auth";
import { CORS_HEADERS, corsPreflight } from "@/lib/oauth/http";
import { handleMcpMessage, RPC, type JsonRpcResponse } from "@/lib/mcp/protocol";
import { buildMcpHandlers } from "@/lib/mcp/server";
import { loadAgentScope } from "@/lib/mcp/scope";

export const dynamic = "force-dynamic";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS_HEADERS };

function rpcError(code: number, message: string, status = 400) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code, message } }), { status, headers: JSON_HEADERS });
}

/**
 * The ERP's MCP endpoint (Streamable HTTP, stateless, JSON responses).
 * ChatGPT connects here; every request must carry a valid OAuth access token.
 */
export async function POST(request: Request) {
  const auth = await authenticateAgentRequest(request, { requiredScope: "erp.read" });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rpcError(RPC.PARSE, "Parse error: body must be JSON");
  }

  const scope = await loadAgentScope(auth.agent.user.id);
  if (!scope) return rpcError(RPC.INTERNAL, "User not found", 401);
  const handlers = buildMcpHandlers(auth.agent, scope);

  const messages = Array.isArray(body) ? body : [body];
  if (messages.length === 0) return rpcError(RPC.INVALID_REQUEST, "Empty batch");
  if (messages.length > 20) return rpcError(RPC.INVALID_REQUEST, "Too many messages in one batch");

  const responses: JsonRpcResponse[] = [];
  for (const message of messages) {
    const response = await handleMcpMessage(message, handlers);
    if (response) responses.push(response);
  }

  // Only notifications: accepted, nothing to say.
  if (responses.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
  const payload = Array.isArray(body) ? responses : responses[0];
  return new Response(JSON.stringify(payload), { status: 200, headers: JSON_HEADERS });
}

/** No server-initiated stream: this server never pushes messages. */
export async function GET(request: Request) {
  const auth = await authenticateAgentRequest(request);
  if (!auth.ok) return auth.response;
  return new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS", ...CORS_HEADERS } });
}

export async function DELETE() {
  return new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS", ...CORS_HEADERS } });
}

export const OPTIONS = corsPreflight;
