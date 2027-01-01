import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, parseUuidParam, requireSession } from "@/lib/api";
import { restoreNote } from "@/lib/services/notes";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const { id } = await context.params;
    const note = await restoreNote(user.id, parseUuidParam(id));
    return apiJson({ note });
  } catch (error) {
    return apiError(error);
  }
}
