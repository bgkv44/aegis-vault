import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { verifyDeviceChallenge } from "@/lib/services/devices";
import { deviceChallengeVerifySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-verify", 30, 60);
    const { id } = await context.params;
    const body = await readJson(request, deviceChallengeVerifySchema, 16_000);
    const unlock = await verifyDeviceChallenge({
      userId: user.id,
      deviceId: parseUuidParam(id),
      sessionId,
      challengeId: body.challengeId,
      challenge: body.challenge,
      signature: body.signature,
      headers: request.headers,
    });
    return apiJson(unlock);
  } catch (error) {
    return apiError(error);
  }
}
