import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  requireSession,
} from "@/lib/api";
import { revokeDevice } from "@/lib/services/devices";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-write", 60, 60);
    const { id } = await context.params;
    const result = await revokeDevice({
      userId: user.id,
      deviceId: parseUuidParam(id),
      currentSessionId: sessionId,
      headers: request.headers,
    });
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
