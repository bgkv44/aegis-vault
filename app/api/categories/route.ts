import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { createCategory } from "@/lib/services/categories";
import { createCategorySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, createCategorySchema, 200_000);
    const category = await createCategory(user.id, body);
    return apiJson({ category }, 201);
  } catch (error) {
    return apiError(error);
  }
}
