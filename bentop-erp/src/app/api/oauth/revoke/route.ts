import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/oauth/crypto";
import { revokeGrant } from "@/lib/oauth/tokens";
import { corsPreflight, oauthJson, readParams } from "@/lib/oauth/http";

/** RFC 7009. Lets an AI app sign itself out. Always answers 200, even for unknown tokens. */
export async function POST(request: Request) {
  const params = await readParams(request).catch(() => ({}) as Record<string, string>);
  if (params.token) {
    const record = await prisma.oAuthToken.findUnique({
      where: { tokenHash: hashToken(params.token) },
      select: { id: true, kind: true, grantId: true },
    });
    if (record) {
      await prisma.$transaction(async (tx) => {
        if (record.kind === "REFRESH") {
          await revokeGrant(tx, record.grantId);
        } else {
          await tx.oAuthToken.updateMany({ where: { id: record.id, revokedAt: null }, data: { revokedAt: new Date() } });
        }
      });
    }
  }
  return oauthJson({});
}

export const OPTIONS = corsPreflight;
