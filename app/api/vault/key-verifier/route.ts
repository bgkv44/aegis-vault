import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { auditFromRequest } from "@/lib/services/audit";
import { initializeVaultKeyVerifier } from "@/lib/services/vault";
import { initializeKeyVerifierSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-key-verifier", 20, 60);
    const body = await readJson(request, initializeKeyVerifierSchema, 8_000);
    const result = await initializeVaultKeyVerifier({
      userId: user.id,
      keyVerifier: body.keyVerifier,
    });
    if (result.initialized) {
      await auditFromRequest(request.headers, {
        userId: user.id,
        actorId: user.id,
        action: "vault.key_verifier_initialized",
        entityType: "vault",
      });
    }
    return apiJson({ ok: true, initialized: result.initialized });
  } catch (error) {
    return apiError(error);
  }
}
