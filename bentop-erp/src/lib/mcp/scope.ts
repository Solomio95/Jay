import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { canViewReports, stockLocationScopeForUser, type PermissionLocationScope } from "@/lib/permissions";

/**
 * What an AI app may read on behalf of one person. It mirrors that person's own
 * role in the ERP: an AI app never sees more than its user could.
 */
export type AgentScope = {
  userId: string;
  role: UserRole;
  /** Locations whose stock, sales and orders are visible. */
  locations: PermissionLocationScope;
  canSeeSales: boolean;
  /** Cost prices, profit and margin. */
  canSeeCost: boolean;
  canSeeConsignment: boolean;
};

const FULL_READ_ROLES = new Set<string>(["ADMIN", "MANAGER", "STAFF", "VIEWER"]);

export function buildAgentScope(input: {
  userId: string;
  role: UserRole;
  defaultLocationId: string | null;
  supervisedLocationIds: string[];
  temporaryLocationIds: string[];
}): AgentScope {
  const { role } = input;
  return {
    userId: input.userId,
    role,
    locations: stockLocationScopeForUser({
      role,
      defaultLocationId: input.defaultLocationId,
      supervisedLocationIds: input.supervisedLocationIds,
      temporaryLocationIds: input.temporaryLocationIds,
    }),
    // Same rule as the Reports pages (promoters are not included).
    canSeeSales: canViewReports(role),
    canSeeCost: role === "ADMIN" || role === "MANAGER",
    canSeeConsignment: FULL_READ_ROLES.has(role),
  };
}

export async function loadAgentScope(userId: string): Promise<AgentScope | null> {
  const now = new Date();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      defaultLocationId: true,
      supervisedLocations: { select: { id: true } },
      temporaryLocations: {
        where: { startsAt: { lte: now }, endsAt: { gte: now } },
        select: { locationId: true },
      },
    },
  });
  if (!user) return null;
  return buildAgentScope({
    userId: user.id,
    role: user.role,
    defaultLocationId: user.defaultLocationId,
    supervisedLocationIds: user.supervisedLocations.map((l) => l.id),
    temporaryLocationIds: user.temporaryLocations.map((t) => t.locationId),
  });
}

/** Prisma filter for a locationId column, limited to what the scope allows. */
export function locationFilter(scope: AgentScope, requested?: string[] | null): { in: string[] } | undefined {
  if (scope.locations === "all") return requested ? { in: requested } : undefined;
  const allowed = requested ? requested.filter((id) => (scope.locations as readonly string[]).includes(id)) : [...scope.locations];
  return { in: allowed };
}
