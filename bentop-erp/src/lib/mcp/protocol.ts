/**
 * Minimal MCP server over Streamable HTTP, stateless, answering with plain JSON.
 * Only what a read-only tool server needs: initialize, ping, tools/list, tools/call.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export const SERVER_INFO = { name: "bentop-erp", title: "Bentop Collection ERP", version: "1.0.0" };

export const SERVER_INSTRUCTIONS = [
  "Read-only access to the Bentop Collection ERP (a Malaysian apparel company). Nothing can be changed through these tools.",
  "SKUs: a parent SKU like 10122MNS groups child SKUs like 10122MNS-01-32 (parent - colour code - size).",
  "Stock 'available' = on hand - reserved (reserved = confirmed orders and pending transfers).",
  "Money is in MYR unless a field says otherwise. Dates are YYYY-MM-DD Malaysian days.",
  "Results only cover what the signed-in person may see in the ERP.",
].join(" ");

export type JsonRpcId = string | number | null;
export type JsonRpcMessage = { jsonrpc?: string; id?: JsonRpcId; method?: string; params?: Record<string, unknown> };
export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export const RPC = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603 };

export type ToolCallResult = { content: { type: "text"; text: string }[]; structuredContent?: unknown; isError?: boolean };

export type McpHandlers = {
  listTools: () => unknown[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolCallResult | null>;
};

const ok = (id: JsonRpcId, result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
const err = (id: JsonRpcId, code: number, message: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

export function negotiateProtocolVersion(requested: unknown) {
  return typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
}

/** Returns the response, or null for notifications (which get no reply). */
export async function handleMcpMessage(message: unknown, handlers: McpHandlers): Promise<JsonRpcResponse | null> {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return err(null, RPC.INVALID_REQUEST, "Invalid JSON-RPC message");
  }
  const msg = message as JsonRpcMessage;
  const isNotification = !("id" in msg) || msg.id === undefined;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification && typeof msg.method !== "string" ? null : err(msg.id ?? null, RPC.INVALID_REQUEST, "Invalid JSON-RPC message");
  }
  if (isNotification) return null;
  const id = msg.id as JsonRpcId;
  const params = (msg.params ?? {}) as Record<string, unknown>;

  switch (msg.method) {
    case "initialize":
      return ok(id, {
        protocolVersion: negotiateProtocolVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      });
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: handlers.listTools() });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") return err(id, RPC.INVALID_PARAMS, "Tool name is required");
      const args = params.arguments ?? {};
      if (typeof args !== "object" || Array.isArray(args)) return err(id, RPC.INVALID_PARAMS, "arguments must be an object");
      const result = await handlers.callTool(name, args as Record<string, unknown>);
      if (!result) return err(id, RPC.INVALID_PARAMS, `Unknown tool: ${name}`);
      return ok(id, result);
    }
    default:
      return err(id, RPC.METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
  }
}
