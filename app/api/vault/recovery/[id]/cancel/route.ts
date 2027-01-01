import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  requireSession,
} from "@/lib/api";
import { cancelRecoveryByUser } from "@/lib/services/recovery";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "recovery-cancel", 20, 60);
    const { id } = await context.params;
    const result = await cancelRecoveryByUser({
      userId: user.id,
      requestId: parseUuidParam(id),
      headers: request.headers,
    });
    return apiJson({ request: result });
  } catch (error) {
    return apiError(error);
  }
}
