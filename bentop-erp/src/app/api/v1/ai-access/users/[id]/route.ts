import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requireAdminSession } from "@/lib/oauth/admin";
import { revokeAllGrantsForUser } from "@/lib/oauth/tokens";

const bodySchema = z.object({ aiAccess: z.boolean() });

/** Switch AI access on or off for one person. Switching off also disconnects all their AI apps. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;

    const { id } = await params;
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "aiAccess must be true or false" } }, { status: 400 });
    }
    const { aiAccess } = parsed.data;

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { id: true, email: true, aiAccess: true } });
      if (!user) return null;

      await tx.user.update({ where: { id }, data: { aiAccess } });
      const disconnected = aiAccess ? 0 : await revokeAllGrantsForUser(tx, id);

      if (user.aiAccess !== aiAccess) {
        await tx.auditLog.create({
          data: {
            userId: admin.adminId,
            action: aiAccess ? "AI_ACCESS_ENABLED" : "AI_ACCESS_DISABLED",
            entityType: "User",
            entityId: id,
            oldValue: { aiAccess: user.aiAccess },
            newValue: { aiAccess, email: user.email, disconnectedApps: disconnected },
          },
        });
      }
      return { id, aiAccess, disconnected };
    });

    if (!result) return Response.json({ error: { code: "NOT_FOUND", message: "User not found" } }, { status: 404 });
    return Response.json({ data: result });
  } catch (error) {
    return handleApiError(error);
  }
}
