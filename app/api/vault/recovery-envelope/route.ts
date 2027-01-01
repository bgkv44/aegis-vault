import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { auditFromRequest, recordAudit } from "@/lib/services/audit";
import { updateRecoveryEnvelope } from "@/lib/services/vault";
import { updateRecoveryEnvelopeSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PUT(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-envelope", 20, 60);
    const body = await readJson(request, updateRecoveryEnvelopeSchema, 64_000);
    const result = await updateRecoveryEnvelope({
      userId: user.id,
      recoveryEnvelope: body.recoveryEnvelope,
      loginPassword: body.loginPassword,
      keyVerifier: body.keyVerifier,
      headers: request.headers,
    });
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "vault.recovery_key_changed",
      entityType: "vault",
    });
    for (const requestId of result.cancelledRecoveryRequests) {
      await recordAudit({
        userId: user.id,
        actorId: user.id,
        action: "recovery_cancelled",
        entityType: "vault_recovery_request",
        entityId: requestId,
        metadata: { requestId, status: "cancelled", reason: "recovery_key_changed" },
      });
    }
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
