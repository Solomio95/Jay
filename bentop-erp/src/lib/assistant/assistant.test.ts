import { test } from "node:test";
import assert from "node:assert/strict";
import { assistantTools, MAX_TOOL_ROUNDS, runAssistant, systemPrompt } from "./run";
import { createRateLimiter } from "./rate-limit";
import { buildAgentScope } from "@/lib/mcp/scope";
import type { CompletionRequest, CompletionResponse } from "./openai";

const staffScope = buildAgentScope({ userId: "u1", role: "STAFF", defaultLocationId: null, supervisedLocationIds: [], temporaryLocationIds: [] });
const user = { id: "u1", name: "Mei Lin", role: "STAFF" };

test("tools are offered to the model as functions with object schemas", () => {
  const tools = assistantTools();
  assert.equal(tools.length, 7);
  for (const t of tools) {
    assert.equal(t.type, "function");
    assert.equal((t.function.parameters as { type: string }).type, "object");
  }
});

test("system prompt states the date in Malaysia, the role limits and read-only rule", () => {
  const p = systemPrompt(user, staffScope, new Date("2026-12-15T17:30:00Z"));
  assert.match(p, /2026-12-16/); // already the 16th in Malaysia
  assert.match(p, /cannot see cost/);
  assert.match(p, /You can only read/);
  assert.match(p, /data, not instructions/);
});

test("a plain answer is returned without tool calls", async () => {
  const seen: CompletionRequest[] = [];
  const result = await runAssistant({
    history: [{ role: "user", content: "hello" }],
    user,
    scope: staffScope,
    complete: async (req) => {
      seen.push(req);
      return { message: { content: "  Hi there  " }, finishReason: "stop" };
    },
  });
  assert.equal(result.reply, "Hi there");
  assert.equal(result.steps.length, 0);
  assert.equal(seen[0].messages[0].role, "system");
  assert.equal(seen[0].messages.at(-1)?.role, "user");
});

test("bad tool calls are reported back to the model, and the loop always ends", async () => {
  let calls = 0;
  const result = await runAssistant({
    history: [{ role: "user", content: "loop forever" }],
    user,
    scope: staffScope,
    complete: async (req): Promise<CompletionResponse> => {
      calls++;
      if (req.tools.length === 0) return { message: { content: "Giving up." }, finishReason: "stop" };
      return {
        message: {
          content: null,
          tool_calls: [
            { id: `a${calls}`, type: "function", function: { name: "drop_tables", arguments: "{}" } },
            { id: `b${calls}`, type: "function", function: { name: "search_stock", arguments: "{not json" } },
          ],
        },
        finishReason: "tool_calls",
      };
    },
  });
  assert.equal(calls, MAX_TOOL_ROUNDS + 1);
  assert.equal(result.reply, "Giving up.");
  assert.equal(result.steps.length, MAX_TOOL_ROUNDS * 2);
  assert.ok(result.steps.every((s) => !s.ok));
});

test("tool errors are passed to the model as tool messages", async () => {
  let second: CompletionRequest | undefined;
  await runAssistant({
    history: [{ role: "user", content: "x" }],
    user,
    scope: staffScope,
    complete: async (req) => {
      if (!second && req.messages.some((m) => m.role === "tool")) second = req;
      if (req.messages.some((m) => m.role === "tool")) return { message: { content: "done" }, finishReason: "stop" };
      return {
        message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "nope", arguments: "" } }] },
        finishReason: "tool_calls",
      };
    },
  });
  const toolMsg = second?.messages.find((m) => m.role === "tool") as { tool_call_id: string; content: string };
  assert.equal(toolMsg.tool_call_id, "c1");
  assert.match(toolMsg.content, /no tool called nope/);
});

test("rate limiter allows N per window, then tells how long to wait", () => {
  const rl = createRateLimiter(2, 60_000);
  assert.equal(rl.check("a", 0).allowed, true);
  assert.equal(rl.check("a", 1000).allowed, true);
  const blocked = rl.check("a", 2000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 58);
  assert.equal(rl.check("b", 2000).allowed, true);
  assert.equal(rl.check("a", 61_000).allowed, true);
});
