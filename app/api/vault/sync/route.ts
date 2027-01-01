import { apiError, apiJson, enforceUserRateLimit, requireSession } from "@/lib/api";
import { syncVault } from "@/lib/services/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-sync", 120, 60);
    return apiJson(await syncVault(user.id));
  } catch (error) {
    return apiError(error);
  }
}
