import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { StockCountReviewClient } from "@/components/inventory/stock-count-review-client";

export const dynamic = "force-dynamic";

export default async function StockCountReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if ((session?.user as { role?: string } | undefined)?.role !== "ADMIN") redirect("/inventory");
  const { id } = await params;
  return <StockCountReviewClient id={id} />;
}
