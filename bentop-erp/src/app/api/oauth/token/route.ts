import { prisma } from "@/lib/db";
import { getResourceUrl } from "@/lib/oauth/config";
import { hashToken, verifyPkce } from "@/lib/oauth/crypto";
import { sameResource } from "@/lib/oauth/authorize";
import { issueTokenPair, revokeGrant } from "@/lib/oauth/tokens";
import { corsPreflight, oauthError, oauthJson, readParams } from "@/lib/oauth/http";

class GrantError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    params = await readParams(request);
  } catch {
    return oauthError("invalid_request", "Could not read the request body");
  }

  const resourceUrl = getResourceUrl(new URL(request.url).origin);
  if (params.resource && !sameResource(params.resource, resourceUrl)) {
    return oauthError("invalid_target", `Unknown resource. Use ${resourceUrl}`);
  }

  try {
    if (params.grant_type === "authorization_code") return await exchangeCode(params);
    if (params.grant_type === "refresh_token") return await refresh(params);
    return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
  } catch (error) {
    if (error instanceof GrantError) return oauthError(error.code, error.message);
    console.error("OAuth token error:", error);
    return oauthError("server_error", "Something went wrong", 500);
  }
}

async function exchangeCode(params: Record<string, string>) {
  const { code, redirect_uri, client_id, code_verifier } = params;
  if (!code || !redirect_uri || !client_id || !code_verifier) {
    return oauthError("invalid_request", "code, redirect_uri, client_id and code_verifier are required");
  }

  const tokens = await prisma.$transaction(async (tx) => {
    const record = await tx.oAuthAuthorizationCode.findUnique({
      where: { codeHash: hashToken(code) },
      include: { client: true, user: { select: { id: true, isActive: true, aiAccess: true } } },
    });
    if (!record) throw new GrantError("invalid_grant", "Unknown authorization code");

    // Single use: only the first exchange can claim the code.
    const claimed = await tx.oAuthAuthorizationCode.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new GrantError("invalid_grant", "Authorization code already used");

    if (record.expiresAt.getTime() <= Date.now()) throw new GrantError("invalid_grant", "Authorization code expired");
    if (record.client.clientId !== client_id) throw new GrantError("invalid_grant", "Code was issued to a different client");
    if (record.redirectUri !== redirect_uri) throw new GrantError("invalid_grant", "redirect_uri does not match");
    if (!verifyPkce(code_verifier, record.codeChallenge)) throw new GrantError("invalid_grant", "PKCE verification failed");
    if (!record.user.isActive || !record.user.aiAccess) {
      throw new GrantError("invalid_grant", "AI access is not switched on for this account");
    }

    const grant = await tx.oAuthGrant.create({
      data: { userId: record.userId, clientId: record.clientId, scope: record.scope, lastUsedAt: new Date() },
    });
    await tx.oAuthClient.update({ where: { id: record.clientId }, data: { lastUsedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        userId: record.userId,
        action: "AI_APP_CONNECTED",
        entityType: "OAuthGrant",
        entityId: grant.id,
        newValue: { app: record.client.clientName, scope: record.scope },
      },
    });

    return issueTokenPair(tx, grant, record.resource);
  });

  return oauthJson(tokens);
}

async function refresh(params: Record<string, string>) {
  const { refresh_token, client_id } = params;
  if (!refresh_token) return oauthError("invalid_request", "refresh_token is required");

  const result = await prisma.$transaction(async (tx) => {
    const record = await tx.oAuthToken.findUnique({
      where: { tokenHash: hashToken(refresh_token) },
      include: {
        grant: { include: { client: true, user: { select: { isActive: true, aiAccess: true } } } },
      },
    });
    if (!record || record.kind !== "REFRESH") throw new GrantError("invalid_grant", "Unknown refresh token");
    if (client_id && record.grant.client.clientId !== client_id) {
      throw new GrantError("invalid_grant", "Token was issued to a different client");
    }
    if (record.grant.revokedAt) throw new GrantError("invalid_grant", "This connection was disconnected");

    // Rotation: each refresh token works once. Seeing a used one again means it may have
    // leaked, so the whole connection is signed out.
    const claimed = await tx.oAuthToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) {
      await revokeGrant(tx, record.grantId);
      return { reused: true as const };
    }

    if (record.expiresAt.getTime() <= Date.now()) throw new GrantError("invalid_grant", "Refresh token expired");
    if (!record.grant.user.isActive || !record.grant.user.aiAccess) {
      throw new GrantError("invalid_grant", "AI access is not switched on for this account");
    }

    return { tokens: await issueTokenPair(tx, record.grant, record.resource) };
  });

  if ("reused" in result) {
    return oauthError("invalid_grant", "Refresh token was already used; the connection has been signed out");
  }
  return oauthJson(result.tokens);
}

export const OPTIONS = corsPreflight;
