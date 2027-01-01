import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { createNote } from "@/lib/services/notes";
import { createNoteSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-write", 300, 60);
    const body = await readJson(request, createNoteSchema, 1_000_000);
    const note = await createNote(user.id, body);
    return apiJson({ note }, 201);
  } catch (error) {
    return apiError(error);
  }
}
