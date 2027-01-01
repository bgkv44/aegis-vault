import { apiError, apiJson, enforceUserRateLimit, parseUuidParam, requireSession } from "@/lib/api";
import { getItemRevisions } from "@/lib/services/items";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-read", 180, 60);
    const { id } = await context.params;
    const revisions = await getItemRevisions(user.id, parseUuidParam(id));
    return apiJson({ revisions });
  } catch (error) {
    return apiError(error);
  }
}
