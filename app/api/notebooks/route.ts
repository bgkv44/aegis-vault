import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { createNotebook } from "@/lib/services/notes";
import { createNotebookSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, createNotebookSchema, 200_000);
    const notebook = await createNotebook(user.id, body);
    return apiJson({ notebook }, 201);
  } catch (error) {
    return apiError(error);
  }
}
