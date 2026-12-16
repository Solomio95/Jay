import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getProtectedResourceMetadataUrl, getResourceUrl } from "./config";
import { hashToken } from "./crypto";
import { CORS_HEADERS } from "./http";
import { sameResource } from "./authorize";

export type AgentContext = {
  user: { id: string; name: string; email: string; role: UserRole; defaultLocationId: string | null };
  grantId: string;
  clientName: string;
  scopes: string[];
};

/** Don't write lastUsedAt on every call; once a minute is plenty for the admin page. */
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

function unauthorized(fallbackOrigin: string | undefined, error?: { code: string; description: string }, status = 401) {
  const parts = [`resource_metadata="${getProtectedResourceMetadataUrl(fallbackOrigin)}"`];
  if (error) parts.push(`error="${error.code}"`, `error_description="${error.description}"`);
  return Response.json(
    { error: { code: status === 403 ? "FORBIDDEN" : "UNAUTHORIZED", message: error?.description ?? "Sign-in required" } },
    {
      status,
      headers: { "WWW-Authenticate": `Bearer ${parts.join(", ")}`, "Cache-Control": "no-store", ...CORS_HEADERS },
    }
  );
}

/**
 * Checks the Bearer token an AI app sent. Every request re-checks that the person is still
 * active and still has AI access, so an admin switching access off takes effect at once.
 */
export async function authenticateAgentRequest(
  request: Request,
  options: { requiredScope?: string } = {}
): Promise<{ ok: true; agent: AgentContext } | { ok: false; response: Response }> {
  const fallbackOrigin = new URL(request.url).origin;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return { ok: false, response: unauthorized(fallbackOrigin) };

  const invalid = (description: string) =>
    ({ ok: false, response: unauthorized(fallbackOrigin, { code: "invalid_token", description }) }) as const;

  const token = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashToken(match[1]) },
    include: {
      grant: {
        include: {
          client: { select: { clientName: true } },
          user: {
            select: { id: true, name: true, email: true, role: true, defaultLocationId: true, isActive: true, aiAccess: true },
          },
        },
      },
    },
  });

  if (!token || token.kind !== "ACCESS") return invalid("Unknown access token");
  if (token.revokedAt || token.grant.revokedAt) return invalid("This connection was disconnected");
  if (token.expiresAt.getTime() <= Date.now()) return invalid("Access token expired");
  if (!sameResource(token.resource, getResourceUrl(fallbackOrigin))) return invalid("Token was issued for a different resource");

  const { user } = token.grant;
  if (!user.isActive) return invalid("This account is inactive");
  if (!user.aiAccess) return invalid("AI access has been switched off for this account");

  const scopes = token.scope.split(" ");
  if (options.requiredScope && !scopes.includes(options.requiredScope)) {
    return {
      ok: false,
      response: unauthorized(
        fallbackOrigin,
        { code: "insufficient_scope", description: `Requires scope ${options.requiredScope}` },
        403
      ),
    };
  }

  const lastUsed = token.grant.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - lastUsed > LAST_USED_WRITE_INTERVAL_MS) {
    await prisma.oAuthGrant.update({ where: { id: token.grantId }, data: { lastUsedAt: new Date() } });
  }

  return {
    ok: true,
    agent: {
      user: { id: user.id, name: user.name, email: user.email, role: user.role, defaultLocationId: user.defaultLocationId },
      grantId: token.grantId,
      clientName: token.grant.client.clientName,
      scopes,
    },
  };
}
