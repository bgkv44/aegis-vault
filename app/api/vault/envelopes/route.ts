import { apiError, apiJson, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getVaultEnvelopes } from "@/lib/services/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-read", 180, 60);
    return apiJson(await getVaultEnvelopes(user.id));
  } catch (error) {
    return apiError(error);
  }
}
