import { handleApiError } from "@/lib/api-error";
import { requireOfficeCounter } from "@/lib/inventory/office-counter";
import { listOpenCounts } from "@/lib/inventory/stock-count-service";

/** Open counts at any location for office staff to count (blind: no system figures). */
export async function GET() {
  try {
    const office = await requireOfficeCounter();
    if (!office.ok) return office.response;
    return Response.json({ data: await listOpenCounts("all") });
  } catch (error) {
    return handleApiError(error);
  }
}
