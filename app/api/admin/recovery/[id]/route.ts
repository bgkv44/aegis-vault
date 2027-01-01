import { apiError, apiJson, enforceUserRateLimit, parseUuidParam, requireAdmin } from "@/lib/api";
import { getAdminRecoveryRequest } from "@/lib/services/recovery";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 180, 60);
    const { id } = await context.params;
    const requestDto = await getAdminRecoveryRequest({ requestId: parseUuidParam(id) });
    return apiJson({ request: requestDto });
  } catch (error) {
    return apiError(error);
  }
}
