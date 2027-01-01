import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, parseUuidParam, requireSession } from "@/lib/api";
import { deleteTagForUser } from "@/lib/services/tags";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const { id } = await context.params;
    await deleteTagForUser(user.id, parseUuidParam(id));
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
