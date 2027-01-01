import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { cancelRecoveryByAdmin } from "@/lib/services/recovery";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    const result = await cancelRecoveryByAdmin({
      actorId: user.id,
      requestId: parseUuidParam(id),
      adminPassword: body.adminPassword,
      headers: request.headers,
    });
    return apiJson({ request: result });
  } catch (error) {
    return apiError(error);
  }
}
