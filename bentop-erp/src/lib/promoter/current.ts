import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getAllowedPromoterLocationIds } from "./access";

/** The signed-in promoter and the counters they may work at today, or an error response. */
export async function requirePromoter() {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) {
    return { ok: false as const, response: Response.json({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 }) };
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, isActive: true, defaultLocationId: true, temporaryLocations: true },
  });
  if (!user?.isActive || user.role !== "PROMOTER") {
    return { ok: false as const, response: Response.json({ error: { code: "FORBIDDEN", message: "Promoter access required" } }, { status: 403 }) };
  }
  const allowedLocationIds = getAllowedPromoterLocationIds({
    now: new Date(),
    defaultLocationId: user.defaultLocationId,
    temporaryLocations: user.temporaryLocations,
  });
  return { ok: true as const, user, allowedLocationIds };
}
