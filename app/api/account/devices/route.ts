import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireSession,
} from "@/lib/api";
import { enrollDevice, listUserDevices } from "@/lib/services/devices";
import { trustedDeviceEnrollmentSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-read", 120, 60);
    return apiJson({ devices: await listUserDevices(user.id) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-enroll", 10, 60);
    const body = await readJson(request, trustedDeviceEnrollmentSchema, 16_000);
    const device = await enrollDevice({
      userId: user.id,
      sessionId,
      input: body,
      headers: request.headers,
    });
    return apiJson({ device }, 201);
  } catch (error) {
    return apiError(error);
  }
}
