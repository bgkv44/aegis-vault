import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseIdParam,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { setUserBlocked } from "@/lib/services/users";
import { adminBlockUserSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminBlockUserSchema, 8_000);
    await setUserBlocked({
      actorId: user.id,
      targetId: parseIdParam(id),
      adminPassword: body.adminPassword,
      action: body.action,
      reason: body.reason,
      headers: request.headers,
    });
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
