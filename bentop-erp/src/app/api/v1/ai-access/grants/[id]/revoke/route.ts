import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requireAdminSession } from "@/lib/oauth/admin";
import { revokeGrant } from "@/lib/oauth/tokens";

/** Disconnect one AI app connection. The app is signed out immediately. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;

    const { id } = await params;
    const grant = await prisma.oAuthGrant.findUnique({
      where: { id },
      select: { id: true, revokedAt: true, userId: true, client: { select: { clientName: true } }, user: { select: { email: true } } },
    });
    if (!grant) return Response.json({ error: { code: "NOT_FOUND", message: "Connection not found" } }, { status: 404 });

    if (!grant.revokedAt) {
      await prisma.$transaction(async (tx) => {
        await revokeGrant(tx, id);
        await tx.auditLog.create({
          data: {
            userId: admin.adminId,
            action: "AI_APP_DISCONNECTED",
            entityType: "OAuthGrant",
            entityId: id,
            newValue: { app: grant.client.clientName, user: grant.user.email },
          },
        });
      });
    }
    return Response.json({ data: { id, revoked: true } });
  } catch (error) {
    return handleApiError(error);
  }
}
