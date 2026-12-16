import { handleApiError } from "@/lib/api-error";
import { requireOfficeCounter } from "@/lib/inventory/office-counter";
import { lookupCountItem } from "@/lib/inventory/stock-count-service";

/** Find one SKU by exact barcode or SKU, for items found that aren't on the count list. */
export async function GET(request: Request) {
  try {
    const office = await requireOfficeCounter();
    if (!office.ok) return office.response;
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    return Response.json({ data: await lookupCountItem(code) });
  } catch (error) {
    return handleApiError(error);
  }
}
