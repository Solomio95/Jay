import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function requireAdminSession() {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) {
    return { ok: false as const, response: Response.json({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 }) };
  }
  if (user.role !== "ADMIN") {
    return { ok: false as const, response: Response.json({ error: { code: "FORBIDDEN", message: "Admin access required" } }, { status: 403 }) };
  }
  return { ok: true as const, adminId: user.id };
}

export type AiAccessUserRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  aiAccess: boolean;
  connections: { id: string; app: string; scope: string; createdAt: string; lastUsedAt: string | null }[];
};

export async function loadAiAccessOverview(): Promise<AiAccessUserRow[]> {
  const users = await prisma.user.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      aiAccess: true,
      oauthGrants: {
        where: { revokedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, scope: true, createdAt: true, lastUsedAt: true, client: { select: { clientName: true } } },
      },
    },
  });

  return users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    aiAccess: u.aiAccess,
    connections: u.oauthGrants.map((g) => ({
      id: g.id,
      app: g.client.clientName,
      scope: g.scope,
      createdAt: g.createdAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    })),
  }));
}
