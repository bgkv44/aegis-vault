import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseIdParam,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { deleteUserByAdmin } from "@/lib/services/users";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    await deleteUserByAdmin({
      actorId: user.id,
      targetId: parseIdParam(id),
      adminPassword: body.adminPassword,
      headers: request.headers,
    });
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
