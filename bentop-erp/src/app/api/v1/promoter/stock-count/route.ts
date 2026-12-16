import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";
import { listOpenCounts } from "@/lib/inventory/stock-count-service";

/**
 * Open count requests at the promoter's counters, with the items to count.
 * Blind count: system quantities are never sent to the promoter.
 */
export async function GET() {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    return Response.json({ data: await listOpenCounts(promoter.allowedLocationIds) });
  } catch (error) {
    return handleApiError(error);
  }
}
