import { handleApiError } from "@/lib/api-error";
import { loadAiAccessOverview, requireAdminSession } from "@/lib/oauth/admin";

export async function GET() {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;
    return Response.json({ data: await loadAiAccessOverview() });
  } catch (error) {
    return handleApiError(error);
  }
}
