import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { readJson } from "@/lib/api";
import { revokeSessionByAdmin } from "@/lib/services/admin";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    await revokeSessionByAdmin({
      actorId: user.id,
      currentSessionId: sessionId,
      sessionId: id.slice(0, 128),
      adminPassword: body.adminPassword,
      headers: request.headers,
    });
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
