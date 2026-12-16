import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";

/** Find one SKU by exact barcode or SKU, for items found at the counter that aren't on the list. */
export async function GET(request: Request) {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    if (!code) return Response.json({ data: null });

    const v = await prisma.productVariant.findFirst({
      where: {
        isActive: true,
        product: { isActive: true },
        OR: [{ barcode: code }, { sku: { equals: code, mode: "insensitive" } }],
      },
      select: { id: true, sku: true, barcode: true, color: true, size: true, product: { select: { name: true, skuPrefix: true } } },
    });
    return Response.json({
      data: v
        ? {
            productVariantId: v.id,
            sku: v.sku,
            barcode: v.barcode,
            color: v.color,
            size: v.size,
            parentSku: v.product.skuPrefix,
            productName: v.product.name,
          }
        : null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
