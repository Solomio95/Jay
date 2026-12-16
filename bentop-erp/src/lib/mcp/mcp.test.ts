import { test } from "node:test";
import assert from "node:assert/strict";
import { handleMcpMessage, LATEST_PROTOCOL_VERSION, RPC, type McpHandlers } from "./protocol";
import { buildAgentScope, locationFilter } from "./scope";
import { malaysiaDayEnd, malaysiaDayStart, toolListing } from "./tools";

const handlers: McpHandlers = {
  listTools: () => [{ name: "t" }],
  callTool: async (name) => (name === "t" ? { content: [{ type: "text", text: "hi" }] } : null),
};
const call = (msg: unknown) => handleMcpMessage(msg, handlers);

test("initialize echoes a supported protocol version, else offers the latest", async () => {
  const a = (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })) as { result: { protocolVersion: string; capabilities: unknown } };
  assert.equal(a.result.protocolVersion, "2025-03-26");
  assert.deepEqual(a.result.capabilities, { tools: { listChanged: false } });
  const b = (await call({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })) as { result: { protocolVersion: string } };
  assert.equal(b.result.protocolVersion, LATEST_PROTOCOL_VERSION);
});

test("notifications get no response; requests do", async () => {
  assert.equal(await call({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.deepEqual(await call({ jsonrpc: "2.0", id: "p", method: "ping" }), { jsonrpc: "2.0", id: "p", result: {} });
});

test("errors: unknown method, unknown tool, bad params, bad message", async () => {
  const m = (await call({ jsonrpc: "2.0", id: 1, method: "resources/list" })) as { error: { code: number } };
  assert.equal(m.error.code, RPC.METHOD_NOT_FOUND);
  const t = (await call({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "nope" } })) as { error: { code: number } };
  assert.equal(t.error.code, RPC.INVALID_PARAMS);
  const p = (await call({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "t", arguments: [1] } })) as { error: { code: number } };
  assert.equal(p.error.code, RPC.INVALID_PARAMS);
  const bad = (await call({ id: 1, method: "ping" })) as { error: { code: number } };
  assert.equal(bad.error.code, RPC.INVALID_REQUEST);
  const ok = (await call({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "t" } })) as { result: unknown };
  assert.ok(ok.result);
});

test("every tool is read-only with an object input schema", () => {
  const tools = toolListing();
  assert.ok(tools.length >= 7);
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.equal((t.inputSchema as { type: string }).type, "object", t.name);
    assert.equal("$schema" in t.inputSchema, false);
  }
  const names = tools.map((t) => t.name);
  for (const n of ["search_stock", "low_stock", "sales_summary", "find_orders", "get_order", "consignment_balances", "list_locations"]) {
    assert.ok(names.includes(n), n);
  }
});

test("AI scope follows the person's ERP role", () => {
  const base = { userId: "u", defaultLocationId: "home", supervisedLocationIds: ["s1"], temporaryLocationIds: ["tmp"] };
  const admin = buildAgentScope({ ...base, role: "ADMIN" });
  assert.equal(admin.locations, "all");
  assert.ok(admin.canSeeSales && admin.canSeeCost && admin.canSeeConsignment);

  const staff = buildAgentScope({ ...base, role: "STAFF" });
  assert.ok(staff.canSeeSales && !staff.canSeeCost && staff.canSeeConsignment);

  const sup = buildAgentScope({ ...base, role: "SUPERVISOR" });
  assert.deepEqual(sup.locations, ["s1"]);
  assert.ok(sup.canSeeSales && !sup.canSeeCost && !sup.canSeeConsignment);

  const promoter = buildAgentScope({ ...base, role: "PROMOTER" });
  assert.deepEqual([...promoter.locations].sort(), ["home", "tmp"]);
  assert.ok(!promoter.canSeeSales && !promoter.canSeeCost && !promoter.canSeeConsignment);
});

test("location filter never widens a scoped user", () => {
  const sup = buildAgentScope({ userId: "u", role: "SUPERVISOR", defaultLocationId: null, supervisedLocationIds: ["a", "b"], temporaryLocationIds: [] });
  assert.deepEqual(locationFilter(sup), { in: ["a", "b"] });
  assert.deepEqual(locationFilter(sup, ["b", "z"]), { in: ["b"] });
  const admin = buildAgentScope({ userId: "u", role: "ADMIN", defaultLocationId: null, supervisedLocationIds: [], temporaryLocationIds: [] });
  assert.equal(locationFilter(admin), undefined);
  assert.deepEqual(locationFilter(admin, ["z"]), { in: ["z"] });
});

test("dates are Malaysian days", () => {
  assert.equal(malaysiaDayStart("2026-12-01").toISOString(), "2026-11-30T16:00:00.000Z");
  assert.equal(malaysiaDayEnd("2026-12-01").toISOString(), "2026-12-01T15:59:59.999Z");
});
