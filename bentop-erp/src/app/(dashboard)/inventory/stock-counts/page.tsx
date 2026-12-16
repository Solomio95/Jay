import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { StockCountsClient } from "@/components/inventory/stock-counts-client";

export const dynamic = "force-dynamic";

export default async function StockCountsPage() {
  const session = await auth();
  if ((session?.user as { role?: string } | undefined)?.role !== "ADMIN") redirect("/inventory");

  const [locations, counts] = await Promise.all([
    prisma.location.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        _count: { select: { defaultUsers: { where: { role: "PROMOTER", isActive: true } } } },
      },
    }),
    prisma.stockCount.findMany({
      orderBy: { requestedAt: "desc" },
      take: 200,
      select: {
        id: true,
        countNumber: true,
        status: true,
        dueDate: true,
        requestedAt: true,
        submittedAt: true,
        location: { select: { name: true } },
        submittedBy: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Stock Counts</h2>
        <p className="text-muted-foreground">
          Ask counters for a full stock count. Promoters count on their phones without seeing the system figure; you review
          the differences and approve before any stock changes. Admin only.
        </p>
      </div>
      <StockCountsClient
        locations={locations.map((l) => ({ id: l.id, name: l.name, type: l.type, promoters: l._count.defaultUsers }))}
        counts={counts.map((c) => ({
          id: c.id,
          countNumber: c.countNumber,
          status: c.status,
          dueDate: c.dueDate?.toISOString() ?? null,
          requestedAt: c.requestedAt.toISOString(),
          submittedAt: c.submittedAt?.toISOString() ?? null,
          location: c.location.name,
          submittedBy: c.submittedBy?.name ?? null,
          items: c._count.lines,
        }))}
      />
    </div>
  );
}
