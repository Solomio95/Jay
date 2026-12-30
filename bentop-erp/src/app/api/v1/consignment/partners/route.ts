import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import {
  consignmentPartnerUpsertSchema,
  type ConsignmentPartnerUpsertInput,
} from "@/lib/validators/consignment";
import { canManageConsignment, forbiddenResponse } from "@/lib/permissions";
import {
  partnerCounterErrorResponse,
  partnerCountersSelect,
  requestedCounterIds,
  setPartnerCounters,
} from "@/lib/consignment/partner-counters";

export function canMutateConsignmentPartners(role: string | undefined) {
  return canManageConsignment(role);
}

export function buildPartnerListArgs() {
  return {
    where: { isActive: true },
    include: {
      ...partnerCountersSelect,
      commissionTiers: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
      },
      overrides: {
        where: { isActive: true },
      },
    },
    orderBy: { name: "asc" },
  } satisfies Prisma.ConsignmentPartnerFindManyArgs;
}

export function buildPartnerWriteData(data: ConsignmentPartnerUpsertInput) {
  return {
    name: data.name,
    contactPerson: data.contactPerson ?? null,
    contactPhone: data.contactPhone ?? null,
    contactEmail: data.contactEmail ?? null,
    paymentTermsDays: data.paymentTermsDays ?? null,
    commissionTiers: {
      create: data.tiers.map((tier) => ({
        name: tier.name,
        minPrice: new Prisma.Decimal(tier.minPrice),
        maxPrice: tier.maxPrice === null ? null : new Prisma.Decimal(tier.maxPrice),
        commissionRate: new Prisma.Decimal(tier.commissionRate),
        sortOrder: tier.sortOrder,
        isActive: true,
        isAvailable: tier.isAvailable ?? true,
      })),
    },
    overrides: {
      create: data.overrides.map((override) => ({
        productId: override.productId ?? null,
        productVariantId: override.productVariantId ?? null,
        tierName: override.tierName,
        commissionRate: new Prisma.Decimal(override.commissionRate),
        notes: override.notes ?? null,
        isActive: true,
      })),
    },
  };
}

export function buildPartnerMutationInclude() {
  return {
    ...partnerCountersSelect,
    commissionTiers: {
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    },
    overrides: {
      where: { isActive: true },
    },
  } satisfies Prisma.ConsignmentPartnerInclude;
}

export function buildPartnerAuditLogData({
  userId,
  action,
  entityId,
  data,
}: {
  userId: string;
  action: "CONSIGNMENT_PARTNER_CREATED" | "CONSIGNMENT_PARTNER_UPDATED";
  entityId: string;
  data: ConsignmentPartnerUpsertInput;
}) {
  return {
    userId,
    action,
    entityType: "ConsignmentPartner",
    entityId,
    newValue: {
      name: data.name,
      counterIds: requestedCounterIds(data) ?? null,
      tierCount: data.tiers.length,
      overrideCount: data.overrides.length,
    },
  };
}

export async function createPartnerWithAudit(
  tx: Prisma.TransactionClient,
  data: ConsignmentPartnerUpsertInput,
  userId: string,
) {
  const created = await tx.consignmentPartner.create({ data: buildPartnerWriteData(data) });
  const counterIds = requestedCounterIds(data);
  if (counterIds) await setPartnerCounters(tx, created.id, counterIds);
  const partner = await tx.consignmentPartner.findUniqueOrThrow({
    where: { id: created.id },
    include: buildPartnerMutationInclude(),
  });

  await tx.auditLog.create({
    data: buildPartnerAuditLogData({
      userId,
      action: "CONSIGNMENT_PARTNER_CREATED",
      entityId: partner.id,
      data,
    }),
  });

  return partner;
}

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return Response.json(
        { error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
        { status: 401 },
      );
    }

    const partners = await prisma.consignmentPartner.findMany(buildPartnerListArgs());

    return Response.json({ data: partners });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return Response.json(
        { error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
        { status: 401 },
      );
    }

    const role = (session.user as unknown as { role?: string }).role;
    if (!canMutateConsignmentPartners(role)) {
      return forbiddenResponse();
    }

    const body = await request.json();
    const parsed = consignmentPartnerUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid input",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      );
    }

    const partner = await prisma.$transaction((tx) =>
      createPartnerWithAudit(tx, parsed.data, session.user.id),
    );

    return Response.json({ data: partner }, { status: 201 });
  } catch (error) {
    return partnerCounterErrorResponse(error) ?? handleApiError(error);
  }
}
