import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { renameDevice } from "@/lib/services/devices";
import { deviceRenameSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "device-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, deviceRenameSchema, 8_000);
    const device = await renameDevice({
      userId: user.id,
      deviceId: parseUuidParam(id),
      name: body.name,
      headers: request.headers,
    });
    return apiJson({ device });
  } catch (error) {
    return apiError(error);
  }
}
