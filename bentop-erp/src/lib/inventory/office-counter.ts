import { auth } from "@/lib/auth";
import { canManageStock } from "@/lib/permissions";

/**
 * Office staff who may count stock at any location (e.g. HQ Warehouse Kedah, or a counter
 * with no promoter): the roles that already do stock in and stock out. Approving stays admin-only.
 */
export async function requireOfficeCounter() {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) {
    return { ok: false as const, response: Response.json({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 }) };
  }
  if (!canManageStock(user.role ?? "")) {
    return { ok: false as const, response: Response.json({ error: { code: "FORBIDDEN", message: "Office staff only" } }, { status: 403 }) };
  }
  return { ok: true as const, userId: user.id };
}
