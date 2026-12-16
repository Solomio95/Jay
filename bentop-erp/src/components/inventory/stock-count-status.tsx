import { Badge } from "@/components/ui/badge";

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  REQUESTED: { label: "Waiting for count", variant: "outline" },
  SUBMITTED: { label: "Ready to review", variant: "default" },
  APPROVED: { label: "Approved", variant: "secondary" },
  CANCELLED: { label: "Cancelled", variant: "outline" },
};

export function StockCountStatus({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, variant: "outline" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}
