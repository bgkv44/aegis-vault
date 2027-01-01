import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { auditFromRequest, recordAudit } from "@/lib/services/audit";
import { updateMasterEnvelope } from "@/lib/services/vault";
import { updateMasterEnvelopeSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PUT(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "vault-envelope", 20, 60);
    const body = await readJson(request, updateMasterEnvelopeSchema, 64_000);
    const result = await updateMasterEnvelope({
      userId: user.id,
      masterEnvelope: body.masterEnvelope,
      loginPassword: body.loginPassword,
      keyVerifier: body.keyVerifier,
      headers: request.headers,
    });
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "vault.master_password_changed",
      entityType: "vault",
    });
    for (const requestId of result.cancelledRecoveryRequests) {
      await recordAudit({
        userId: user.id,
        actorId: user.id,
        action: "recovery_cancelled",
        entityType: "vault_recovery_request",
        entityId: requestId,
        metadata: { requestId, status: "cancelled", reason: "master_password_changed" },
      });
    }
    return apiJson({ ok: true, keyVersion: result.keyVersion });
  } catch (error) {
    return apiError(error);
  }
}
