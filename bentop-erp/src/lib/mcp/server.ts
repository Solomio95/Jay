import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AgentContext } from "@/lib/oauth/agent-auth";
import type { McpHandlers, ToolCallResult } from "./protocol";
import { findTool, toolListing, ToolError } from "./tools";
import type { AgentScope } from "./scope";

const MAX_LOGGED_ARG_CHARS = 1000;

function textResult(data: unknown, isError = false): ToolCallResult {
  return {
    content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }],
    ...(isError ? { isError: true } : { structuredContent: data }),
  };
}

/** Every tool call is written to the audit log under the person who connected the app. */
async function logToolCall(agent: AgentContext, tool: string, args: unknown, outcome: string) {
  let argText = JSON.stringify(args ?? {});
  if (argText.length > MAX_LOGGED_ARG_CHARS) argText = `${argText.slice(0, MAX_LOGGED_ARG_CHARS)}…`;
  try {
    await prisma.auditLog.create({
      data: {
        userId: agent.user.id,
        action: "AI_TOOL_CALL",
        entityType: "AIConnection",
        entityId: agent.grantId,
        newValue: { via: agent.clientName, tool, arguments: argText, outcome },
      },
    });
  } catch (error) {
    console.error("Could not write AI tool audit entry:", error);
  }
}

export function buildMcpHandlers(agent: AgentContext, scope: AgentScope, now = new Date()): McpHandlers {
  return {
    listTools: toolListing,
    callTool: async (name, rawArgs) => {
      const tool = findTool(name);
      if (!tool) return null;

      const parsed = tool.input.safeParse(rawArgs);
      if (!parsed.success) {
        const message = `Invalid arguments: ${z.prettifyError(parsed.error)}`;
        await logToolCall(agent, name, rawArgs, "invalid_arguments");
        return textResult(message, true);
      }

      try {
        const data = await tool.handler(parsed.data, { scope, now });
        await logToolCall(agent, name, parsed.data, "ok");
        return textResult(data);
      } catch (error) {
        if (error instanceof ToolError) {
          await logToolCall(agent, name, parsed.data, "refused");
          return textResult(error.message, true);
        }
        console.error(`MCP tool ${name} failed:`, error);
        await logToolCall(agent, name, parsed.data, "error");
        return textResult("The ERP hit an error running this tool. Try again, or ask an admin to check the server log.", true);
      }
    },
  };
}
