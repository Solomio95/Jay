// One-off step for the "one partner, many counters" update. Run once after `prisma db push`.
//
//   node --env-file=.env scripts/migrate-partner-counters.mjs            # report only
//   node --env-file=.env scripts/migrate-partner-counters.mjs --apply    # copy the links
//
// Before the update each partner pointed at one counter (consignment_partners.locationId).
// Now each counter points at its partner (locations.consignmentPartnerId), so a chain can
// have many counters. This copies every old link across, unless the counter already has a
// partner. It never removes anything, so running it twice is harmless.
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

try {
  const partners = await prisma.consignmentPartner.findMany({
    where: { legacyLocationId: { not: null } },
    select: { id: true, name: true, legacyLocationId: true },
  });
  const locations = new Map(
    (
      await prisma.location.findMany({
        where: { id: { in: partners.map((p) => p.legacyLocationId) } },
        select: { id: true, name: true, consignmentPartnerId: true },
      })
    ).map((l) => [l.id, l]),
  );

  const toCopy = [];
  for (const p of partners) {
    const loc = locations.get(p.legacyLocationId);
    if (!loc) console.log(`SKIP  ${p.name}: its old counter no longer exists`);
    else if (loc.consignmentPartnerId === p.id) console.log(`OK    ${loc.name} → ${p.name} (already linked)`);
    else if (loc.consignmentPartnerId) console.log(`SKIP  ${loc.name}: already linked to another partner, left as is`);
    else {
      console.log(`${apply ? "COPY " : "WOULD"} ${loc.name} → ${p.name}`);
      toCopy.push({ partner: p, location: loc });
    }
  }

  if (apply && toCopy.length > 0) {
    const admin = await prisma.user.findFirst({ where: { role: "ADMIN", isActive: true }, orderBy: { createdAt: "asc" } });
    if (!admin) throw new Error("No active ADMIN user to record the change against in the audit log.");
    await prisma.$transaction(async (tx) => {
      for (const { partner, location } of toCopy) {
        await tx.location.update({ where: { id: location.id }, data: { consignmentPartnerId: partner.id } });
        await tx.auditLog.create({
          data: {
            userId: admin.id,
            action: "PARTNER_COUNTER_LINK_MIGRATED",
            entityType: "Location",
            entityId: location.id,
            newValue: { counter: location.name, partner: partner.name },
          },
        });
      }
    });
  }
  console.log(
    `\n${partners.length} old link(s); ${toCopy.length} ${apply ? "copied" : "to copy (run with --apply)"}.`,
  );
} finally {
  await prisma.$disconnect();
}
