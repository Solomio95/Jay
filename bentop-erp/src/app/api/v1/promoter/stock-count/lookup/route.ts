import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";
import { lookupCountItem } from "@/lib/inventory/stock-count-service";

/** Find one SKU by exact barcode or SKU, for items found at the counter that aren't on the list. */
export async function GET(request: Request) {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    return Response.json({ data: await lookupCountItem(code) });
  } catch (error) {
    return handleApiError(error);
  }
}
