import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getAllowedPromoterLocationIds } from "@/lib/promoter/access";
import { CountBanner } from "@/components/promoter/count-banner";

export default async function PromoterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (session?.user.role !== "PROMOTER") {
    redirect("/");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { defaultLocationId: true, temporaryLocations: true },
  });
  const locationIds = user
    ? getAllowedPromoterLocationIds({ now: new Date(), defaultLocationId: user.defaultLocationId, temporaryLocations: user.temporaryLocations })
    : [];
  const openCounts = locationIds.length
    ? await prisma.stockCount.findMany({
        where: { locationId: { in: locationIds }, status: "REQUESTED" },
        select: { dueDate: true, location: { select: { name: true } } },
        orderBy: { dueDate: "asc" },
      })
    : [];

  return (
    <>
      {openCounts.length > 0 && (
        <CountBanner
          locations={[...new Set(openCounts.map((c) => c.location.name))]}
          dueDate={openCounts.find((c) => c.dueDate)?.dueDate?.toISOString() ?? null}
        />
      )}
      {children}
    </>
  );
}
