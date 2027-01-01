import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { completeRecovery } from "@/lib/services/recovery";
import { recoveryCompleteSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "recovery-complete", 20, 60);
    const { id } = await context.params;
    const body = await readJson(request, recoveryCompleteSchema, 64_000);
    const result = await completeRecovery({
      userId: user.id,
      sessionId,
      requestId: parseUuidParam(id),
      masterEnvelope: body.masterEnvelope,
      expectedKeyVersion: body.expectedKeyVersion,
      headers: request.headers,
    });
    return apiJson({
      ok: true,
      keyVersion: result.keyVersion,
      revokedSessions: result.revokedSessions,
      revokedDevices: result.revokedDevices,
    });
  } catch (error) {
    return apiError(error);
  }
}
