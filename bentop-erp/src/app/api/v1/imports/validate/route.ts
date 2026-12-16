import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { parseCsv } from "@/lib/csv/csv";
import { prisma } from "@/lib/db";
import { mergeImportErrors, validateImportRows, type ImportType } from "@/lib/imports/validation";
import { checkLocationImportReferences } from "@/lib/imports/locations";
import { canManageImports, forbiddenResponse } from "@/lib/permissions";

const allowedTypes = ["product-variants", "locations", "consignment-partners", "opening-stock"] as const;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return Response.json({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 });
    }

    const role = (session.user as unknown as { role: string }).role;
    if (!canManageImports(role)) {
      return forbiddenResponse();
    }

    const body = await request.json();
    const type = String(body.type ?? "");
    const csv = String(body.csv ?? "");

    if (!allowedTypes.includes(type as ImportType)) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Unknown import type" } }, { status: 400 });
    }

    const rows = parseCsv(csv);
    const validation = validateImportRows(type as ImportType, rows);
    if (type === "locations") {
      // Partners and supervisors named in the file must already exist.
      const refs = await checkLocationImportReferences(prisma, rows);
      return Response.json({ data: { ...mergeImportErrors(validation, refs.errors), preview: refs.preview } });
    }
    return Response.json({ data: validation });
  } catch (error) {
    return handleApiError(error);
  }
}
