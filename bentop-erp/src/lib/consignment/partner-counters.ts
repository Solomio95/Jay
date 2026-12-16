import type { Prisma } from "@prisma/client";

/**
 * A consignment partner (often a chain such as Billion or The Store) can have many counters.
 * Each counter belongs to at most one partner: Location.consignmentPartnerId.
 */
export class PartnerCounterError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

/** The counters to show with a partner. */
export const partnerCountersSelect = {
  locations: {
    select: { id: true, name: true, state: true, isActive: true },
    orderBy: { name: "asc" },
  },
} satisfies Prisma.ConsignmentPartnerInclude;

/** The ids a partner write asks for: `locationIds`, or the old single `locationId`; undefined means "leave as is". */
export function requestedCounterIds(data: { locationIds?: string[] | null; locationId?: string | null }) {
  if (data.locationIds) return [...new Set(data.locationIds)];
  if (data.locationId !== undefined) return data.locationId ? [data.locationId] : [];
  return undefined;
}

/** Whether a shipment to `toLocationId` fits the partner: any counter when the partner has none, else one of its own. */
export function partnerAcceptsCounter(partner: { locationIds: string[] }, toLocationId: string) {
  return partner.locationIds.length === 0 || partner.locationIds.includes(toLocationId);
}

/**
 * Makes `locationIds` exactly the partner's counters. Counters dropped from the list are released.
 * A counter that already belongs to another partner is refused rather than silently moved.
 */
export async function setPartnerCounters(tx: Prisma.TransactionClient, partnerId: string, locationIds: string[]) {
  const ids = [...new Set(locationIds)];
  if (ids.length > 0) {
    const locations = await tx.location.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, type: true, consignmentPartnerId: true, consignmentPartner: { select: { name: true } } },
    });
    if (locations.length !== ids.length) {
      throw new PartnerCounterError("NOT_FOUND", "One or more counters were not found.", 404);
    }
    const notCounters = locations.filter((l) => l.type !== "CONSIGNMENT");
    if (notCounters.length > 0) {
      throw new PartnerCounterError(
        "VALIDATION_ERROR",
        `Only consignment counters can belong to a partner: ${notCounters.map((l) => l.name).join(", ")}.`,
        400,
      );
    }
    const taken = locations.filter((l) => l.consignmentPartnerId && l.consignmentPartnerId !== partnerId);
    if (taken.length > 0) {
      throw new PartnerCounterError(
        "COUNTER_TAKEN",
        `Already linked to another partner: ${taken.map((l) => `${l.name} (${l.consignmentPartner?.name})`).join(", ")}. Remove it there first.`,
      );
    }
  }
  await tx.location.updateMany({
    where: { consignmentPartnerId: partnerId, id: { notIn: ids } },
    data: { consignmentPartnerId: null },
  });
  if (ids.length > 0) {
    await tx.location.updateMany({ where: { id: { in: ids } }, data: { consignmentPartnerId: partnerId } });
  }
  return ids;
}

export function partnerCounterErrorResponse(error: unknown) {
  if (!(error instanceof PartnerCounterError)) return null;
  return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
}
