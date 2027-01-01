import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { createItem } from "@/lib/services/items";
import { createItemSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, createItemSchema, 1_000_000);
    const item = await createItem(user.id, body);
    return apiJson({ item }, 201);
  } catch (error) {
    return apiError(error);
  }
}
