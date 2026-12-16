import type { Prisma, PrismaClient } from "@prisma/client";
import { emptyImportApplySummary } from "./apply";
import { parseYesNo, splitList, type ImportValidationError } from "./validation";

type Db = PrismaClient | Prisma.TransactionClient;
type Row = Record<string, string>;

const lower = (v: string) => v.trim().toLowerCase();

async function lookups(db: Db, rows: Row[]) {
  const partnerNames = [...new Set(rows.map((r) => r.partnerName?.trim()).filter(Boolean))] as string[];
  const emails = [...new Set(rows.flatMap((r) => splitList(r.supervisorEmails).map(lower)))];
  const names = [...new Set(rows.map((r) => r.name?.trim()).filter(Boolean))] as string[];
  const [partners, users, existing] = await Promise.all([
    partnerNames.length
      ? db.consignmentPartner.findMany({
          where: { isActive: true, OR: partnerNames.map((name) => ({ name: { equals: name, mode: "insensitive" as const } })) },
          select: { id: true, name: true },
        })
      : [],
    emails.length
      ? db.user.findMany({
          where: { OR: emails.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) },
          select: { id: true, email: true, role: true, isActive: true },
        })
      : [],
    names.length
      ? db.location.findMany({
          where: { OR: names.map((name) => ({ name: { equals: name, mode: "insensitive" as const } })) },
          select: { id: true, name: true, consignmentPartnerId: true, consignmentPartner: { select: { name: true } } },
        })
      : [],
  ]);
  return {
    partnerByName: new Map(partners.map((p) => [lower(p.name), p])),
    userByEmail: new Map(users.map((u) => [lower(u.email), u])),
    locationByName: new Map(existing.map((l) => [lower(l.name), l])),
  };
}

/**
 * Checks a locations file against the database: partners and supervisors must already exist,
 * and a counter already linked to one partner is not silently moved to another.
 */
export async function checkLocationImportReferences(db: Db, rows: Row[]) {
  const { partnerByName, userByEmail, locationByName } = await lookups(db, rows);
  const errors: ImportValidationError[] = [];
  let toCreate = 0;
  let toUpdate = 0;
  rows.forEach((row, index) => {
    const messages: string[] = [];
    const existing = row.name ? locationByName.get(lower(row.name)) : undefined;
    if (existing) toUpdate += 1;
    else toCreate += 1;
    if (row.partnerName?.trim()) {
      const partner = partnerByName.get(lower(row.partnerName));
      if (!partner) {
        messages.push(`partnerName: no active partner called "${row.partnerName.trim()}". Add the partner first.`);
      } else if (existing?.consignmentPartnerId && existing.consignmentPartnerId !== partner.id) {
        messages.push(`partnerName: ${existing.name} is already linked to ${existing.consignmentPartner?.name}. Change it on the Partners page.`);
      }
    }
    if (existing?.consignmentPartnerId && row.type?.trim().toUpperCase() !== "CONSIGNMENT") {
      messages.push(`type: ${existing.name} belongs to ${existing.consignmentPartner?.name}, so it must stay CONSIGNMENT.`);
    }
    for (const email of splitList(row.supervisorEmails)) {
      const user = userByEmail.get(lower(email));
      if (!user) messages.push(`supervisorEmails: no user with email ${email}. Create the supervisor login first.`);
      else if (!user.isActive) messages.push(`supervisorEmails: ${email} is deactivated.`);
      else if (user.role !== "SUPERVISOR") messages.push(`supervisorEmails: ${email} is a ${user.role}, not a SUPERVISOR.`);
    }
    if (messages.length) errors.push({ rowNumber: index + 2, messages });
  });
  return { errors, preview: { toCreate, toUpdate } };
}

/**
 * Creates or updates locations by name. On an update, blank optional cells leave the current
 * value alone. Partner and supervisors are added, never removed (use the app for that).
 */
export async function importLocations(tx: Prisma.TransactionClient, rows: Row[], userId: string) {
  const { partnerByName, userByEmail, locationByName } = await lookups(tx, rows);
  const summary = emptyImportApplySummary();
  for (const row of rows) {
    const existing = locationByName.get(lower(row.name));
    const opt = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
    const isActive = row.isActive?.trim() ? (parseYesNo(row.isActive) ?? true) : existing ? undefined : true;
    const partner = row.partnerName?.trim() ? partnerByName.get(lower(row.partnerName)) : undefined;
    const supervisors = splitList(row.supervisorEmails)
      .map((email) => userByEmail.get(lower(email)))
      .filter((u): u is NonNullable<typeof u> => Boolean(u));
    const data = {
      // Matched ignoring capitals; an update keeps the name as it's already spelled.
      name: existing ? existing.name : row.name.trim(),
      type: row.type as "WAREHOUSE" | "RETAIL_STORE" | "CONSIGNMENT",
      address: opt(row.address),
      state: opt(row.state),
      contactPerson: opt(row.contactPerson),
      contactPhone: opt(row.contactPhone),
      isActive,
      ...(partner ? { consignmentPartner: { connect: { id: partner.id } } } : {}),
      ...(supervisors.length ? { supervisors: { connect: supervisors.map((u) => ({ id: u.id })) } } : {}),
    };

    const location = existing
      ? await tx.location.update({ where: { id: existing.id }, data })
      : await tx.location.create({ data: { ...data, isActive: isActive ?? true } });
    if (existing) summary.updated += 1;
    else summary.created += 1;

    await tx.auditLog.create({
      data: {
        userId,
        action: existing ? "IMPORT_UPDATE" : "IMPORT_CREATE",
        entityType: "Location",
        entityId: location.id,
        newValue: {
          name: location.name,
          type: location.type,
          state: location.state,
          isActive: location.isActive,
          partner: partner?.name ?? null,
          supervisors: supervisors.map((u) => u.email),
        },
      },
    });
  }
  return summary;
}
