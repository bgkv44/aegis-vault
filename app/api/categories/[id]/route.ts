import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { deleteCategory, updateCategory } from "@/lib/services/categories";
import { updateCategorySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const { id } = await context.params;
    const body = await readJson(request, updateCategorySchema, 200_000);
    const category = await updateCategory(user.id, parseUuidParam(id), body);
    return apiJson({ category });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const { id } = await context.params;
    await deleteCategory(user.id, parseUuidParam(id));
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
