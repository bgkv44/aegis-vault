import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { addFavorite, removeFavorite } from "@/lib/services/favorites";
import { favoriteSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, favoriteSchema, 8_000);
    const favorite = await addFavorite(user.id, body.targetType, body.targetId);
    return apiJson({ favorite });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, favoriteSchema, 8_000);
    await removeFavorite(user.id, body.targetType, body.targetId);
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
