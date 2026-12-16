import type { Prisma } from "@prisma/client";
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS } from "./config";
import { hashToken, randomToken } from "./crypto";

export type IssuedTokens = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

/** Creates a new access + refresh token pair for a grant. Returns the raw tokens once. */
export async function issueTokenPair(
  tx: Prisma.TransactionClient,
  grant: { id: string; scope: string },
  resource: string
): Promise<IssuedTokens> {
  const accessToken = `bta_${randomToken()}`;
  const refreshToken = `btr_${randomToken()}`;
  const now = Date.now();

  await tx.oAuthToken.createMany({
    data: [
      {
        tokenHash: hashToken(accessToken),
        kind: "ACCESS",
        grantId: grant.id,
        resource,
        scope: grant.scope,
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      },
      {
        tokenHash: hashToken(refreshToken),
        kind: "REFRESH",
        grantId: grant.id,
        resource,
        scope: grant.scope,
        expiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
      },
    ],
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: grant.scope,
  };
}

/** Signs an app out: the grant and all of its tokens stop working. */
export async function revokeGrant(tx: Prisma.TransactionClient, grantId: string) {
  const now = new Date();
  await tx.oAuthGrant.updateMany({ where: { id: grantId, revokedAt: null }, data: { revokedAt: now } });
  await tx.oAuthToken.updateMany({ where: { grantId, revokedAt: null }, data: { revokedAt: now } });
}

/** Revokes every AI app connection a person has (used when an admin turns AI access off). */
export async function revokeAllGrantsForUser(tx: Prisma.TransactionClient, userId: string) {
  const grants = await tx.oAuthGrant.findMany({
    where: { userId, revokedAt: null },
    select: { id: true },
  });
  for (const g of grants) await revokeGrant(tx, g.id);
  return grants.length;
}
