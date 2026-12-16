import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";
import { countSubmitSchema, stockCountErrorResponse, submitCount } from "@/lib/inventory/stock-count-service";

/** A promoter submits a full count. Stock is not changed until an admin approves. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    const { id } = await params;

    const parsed = countSubmitSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Counts must be whole numbers from 0 up." } }, { status: 400 });
    }
    const count = await submitCount(id, parsed.data.entries, promoter.user.id, promoter.allowedLocationIds);
    return Response.json({ data: { id: count.id, countNumber: count.countNumber, status: "SUBMITTED" } });
  } catch (error) {
    return stockCountErrorResponse(error) ?? handleApiError(error);
  }
}
