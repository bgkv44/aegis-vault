import { apiError, apiJson, assertSameOrigin, enforceIpRateLimit, readJson } from "@/lib/api";
import { completePasswordReset } from "@/lib/services/users";
import { resetPasswordSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    await enforceIpRateLimit(request, "activation", 10, 10 * 60);
    const body = await readJson(request, resetPasswordSchema, 32_000);
    const result = await completePasswordReset(body, request.headers);
    return apiJson({ ok: true, username: result.username });
  } catch (error) {
    return apiError(error);
  }
}
