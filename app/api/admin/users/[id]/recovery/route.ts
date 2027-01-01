import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseIdParam,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { getAdminRecoveryStatus, initiateRecovery } from "@/lib/services/recovery";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 180, 60);
    const { id } = await context.params;
    const status = await getAdminRecoveryStatus({
      actorId: user.id,
      targetId: parseIdParam(id),
    });
    return apiJson(status);
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    const result = await initiateRecovery({
      actorId: user.id,
      targetId: parseIdParam(id),
      adminPassword: body.adminPassword,
      headers: request.headers,
    });
    return apiJson({ request: result }, 201);
  } catch (error) {
    return apiError(error);
  }
}
