import { handleApiError } from "@/lib/api-error";
import { requireOfficeCounter } from "@/lib/inventory/office-counter";
import { countSubmitSchema, stockCountErrorResponse, submitCount } from "@/lib/inventory/stock-count-service";

/** Office staff send a full count for any location. Stock changes only when an admin approves. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const office = await requireOfficeCounter();
    if (!office.ok) return office.response;
    const { id } = await params;
    const parsed = countSubmitSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Counts must be whole numbers from 0 up." } }, { status: 400 });
    }
    const count = await submitCount(id, parsed.data.entries, office.userId, "all");
    return Response.json({ data: { id: count.id, countNumber: count.countNumber, status: "SUBMITTED" } });
  } catch (error) {
    return stockCountErrorResponse(error) ?? handleApiError(error);
  }
}
