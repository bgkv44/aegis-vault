import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  requireSession,
} from "@/lib/api";
import { disableDevice } from "@/lib/services/devices";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-write", 60, 60);
    const { id } = await context.params;
    const device = await disableDevice({
      userId: user.id,
      deviceId: parseUuidParam(id),
      headers: request.headers,
    });
    return apiJson({ device });
  } catch (error) {
    return apiError(error);
  }
}
