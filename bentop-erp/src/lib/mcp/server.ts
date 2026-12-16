import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AgentContext } from "@/lib/oauth/agent-auth";
import type { McpHandlers, ToolCallResult } from "./protocol";
import { findTool, toolListing, ToolError } from "./tools";
import type { AgentScope } from "./scope";

const MAX_LOGGED_ARG_CHARS = 1000;

/** Who is asking, for the audit log: "ChatGPT" via a connection, or the in-app assistant. */
export type ToolAudit = { userId: string; via: string; entityType: string; entityId: string };

export type ToolRun =
  | { ok: true; data: unknown }
  | { ok: false; message: string; outcome: "invalid_arguments" | "refused" | "error" }
  | null;

async function logToolCall(audit: ToolAudit, tool: string, args: unknown, outcome: string) {
  let argText = JSON.stringify(args ?? {});
  if (argText.length > MAX_LOGGED_ARG_CHARS) argText = `${argText.slice(0, MAX_LOGGED_ARG_CHARS)}…`;
  try {
    await prisma.auditLog.create({
      data: {
        userId: audit.userId,
        action: "AI_TOOL_CALL",
        entityType: audit.entityType,
        entityId: audit.entityId,
        newValue: { via: audit.via, tool, arguments: argText, outcome },
      },
    });
  } catch (error) {
    console.error("Could not write AI tool audit entry:", error);
  }
}

/** Runs one read-only ERP tool within the person's scope and audits it. null = no such tool. */
export async function runErpTool(
  name: string,
  rawArgs: unknown,
  ctx: { scope: AgentScope; now: Date; audit: ToolAudit }
): Promise<ToolRun> {
  const tool = findTool(name);
  if (!tool) return null;

  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    await logToolCall(ctx.audit, name, rawArgs, "invalid_arguments");
    return { ok: false, outcome: "invalid_arguments", message: `Invalid arguments: ${z.prettifyError(parsed.error)}` };
  }

  try {
    const data = await tool.handler(parsed.data, { scope: ctx.scope, now: ctx.now });
    await logToolCall(ctx.audit, name, parsed.data, "ok");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ToolError) {
      await logToolCall(ctx.audit, name, parsed.data, "refused");
      return { ok: false, outcome: "refused", message: error.message };
    }
    console.error(`ERP tool ${name} failed:`, error);
    await logToolCall(ctx.audit, name, parsed.data, "error");
    return {
      ok: false,
      outcome: "error",
      message: "The ERP hit an error running this tool. Try again, or ask an admin to check the server log.",
    };
  }
}

function toMcpResult(run: Exclude<ToolRun, null>): ToolCallResult {
  if (run.ok) return { content: [{ type: "text", text: JSON.stringify(run.data) }], structuredContent: run.data };
  return { content: [{ type: "text", text: run.message }], isError: true };
}

export function buildMcpHandlers(agent: AgentContext, scope: AgentScope, now = new Date()): McpHandlers {
  const audit: ToolAudit = { userId: agent.user.id, via: agent.clientName, entityType: "AIConnection", entityId: agent.grantId };
  return {
    listTools: toolListing,
    callTool: async (name, rawArgs) => {
      const run = await runErpTool(name, rawArgs, { scope, now, audit });
      return run ? toMcpResult(run) : null;
    },
  };
}
