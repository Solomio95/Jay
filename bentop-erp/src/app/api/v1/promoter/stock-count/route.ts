import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";
import { loadCountItems } from "@/lib/inventory/stock-count";

/**
 * Open count requests at the promoter's counters, with the items to count.
 * Blind count: system quantities are never sent to the promoter.
 */
export async function GET() {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    const { allowedLocationIds } = promoter;

    const [open, recent] = await Promise.all([
      prisma.stockCount.findMany({
        where: { locationId: { in: allowedLocationIds }, status: "REQUESTED" },
        orderBy: { requestedAt: "asc" },
        select: {
          id: true,
          countNumber: true,
          note: true,
          dueDate: true,
          requestedAt: true,
          location: { select: { id: true, name: true } },
        },
      }),
      prisma.stockCount.findMany({
        where: { locationId: { in: allowedLocationIds }, status: { in: ["SUBMITTED", "APPROVED"] } },
        orderBy: { submittedAt: "desc" },
        take: 5,
        select: {
          countNumber: true,
          status: true,
          submittedAt: true,
          location: { select: { name: true } },
          submittedBy: { select: { name: true } },
        },
      }),
    ]);

    const counts = await Promise.all(
      open.map(async (c) => ({ ...c, items: await loadCountItems(prisma, c.location.id) }))
    );
    return Response.json({ data: { counts, recent } });
  } catch (error) {
    return handleApiError(error);
  }
}
