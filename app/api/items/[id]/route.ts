import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { trashItem, updateItem } from "@/lib/services/items";
import { updateItemSchema } from "@/lib/validation";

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
    const itemId = parseUuidParam(id);
    const body = await readJson(request, updateItemSchema, 1_000_000);
    const item = await updateItem(user.id, itemId, body);
    return apiJson({ item });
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
    const itemId = parseUuidParam(id);
    const item = await trashItem(user.id, itemId);
    return apiJson({ item });
  } catch (error) {
    return apiError(error);
  }
}
