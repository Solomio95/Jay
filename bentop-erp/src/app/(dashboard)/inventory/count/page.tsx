import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { canManageStock } from "@/lib/permissions";
import { StockCountForm } from "@/components/inventory/stock-count-form";

/** Office staff count a location themselves, e.g. HQ Warehouse Kedah or a counter with no promoter. */
export default async function OfficeCountPage() {
  const session = await auth();
  if (!canManageStock(session?.user.role ?? "")) redirect("/inventory");
  return <StockCountForm mode="office" />;
}
