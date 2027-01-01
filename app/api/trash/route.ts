import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireSession } from "@/lib/api";
import { emptyTrash } from "@/lib/services/notes";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const result = await emptyTrash(user.id);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
