import { apiError, apiJson, enforceUserRateLimit, parseIdParam, requireAdmin } from "@/lib/api";
import { listUserDevices } from "@/lib/services/devices";
import { getManageableTarget } from "@/lib/services/users";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 180, 60);
    const { id } = await context.params;
    const target = await getManageableTarget(user.id, parseIdParam(id));
    return apiJson({ devices: await listUserDevices(target.id) });
  } catch (error) {
    return apiError(error);
  }
}
