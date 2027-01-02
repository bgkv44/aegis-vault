import { apiError, apiJson, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { getVaultEnvelopes } from "@/lib/services/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    const { id } = await context.params;
    const envelopes = await getVaultEnvelopes(id);
    return apiJson({ vaultId: envelopes.vaultId, master: envelopes.master });
  } catch (error) {
    return apiError(error);
  }
}
