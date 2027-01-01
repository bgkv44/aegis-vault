import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseUuidParam,
  readJson,
  requireSession,
} from "@/lib/api";
import { confirmRecovery } from "@/lib/services/recovery";
import { recoveryConfirmSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "recovery-confirm", 20, 300);
    const { id } = await context.params;
    const body = await readJson(request, recoveryConfirmSchema, 8_000);
    const result = await confirmRecovery({
      userId: user.id,
      requestId: parseUuidParam(id),
      token: body.token,
      loginPassword: body.loginPassword,
      headers: request.headers,
    });
    return apiJson({ request: result });
  } catch (error) {
    return apiError(error);
  }
}
