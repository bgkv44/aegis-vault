import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { createDeviceChallenge } from "@/lib/services/devices";
import { deviceChallengeRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-challenge", 60, 60);
    const { id } = await context.params;
    await readJson(request, deviceChallengeRequestSchema, 8_000);
    const challenge = await createDeviceChallenge({
      userId: user.id,
      deviceId: parseUuidParam(id),
      sessionId,
    });
    return apiJson(challenge);
  } catch (error) {
    return apiError(error);
  }
}
