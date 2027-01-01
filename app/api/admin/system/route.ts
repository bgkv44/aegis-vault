import { apiError, apiJson, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { getSystemStatus } from "@/lib/services/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    return apiJson(await getSystemStatus());
  } catch (error) {
    return apiError(error);
  }
}
