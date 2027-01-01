import { apiError, apiJson, assertSameOrigin, enforceIpRateLimit, readJson } from "@/lib/api";
import { completeActivation } from "@/lib/services/users";
import { activateAccountSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    await enforceIpRateLimit(request, "activation", 10, 10 * 60);
    const body = await readJson(request, activateAccountSchema, 1_400_000);
    const result = await completeActivation(body, request.headers);
    return apiJson(
      { ok: true, username: result.username, trustedDeviceEnrolled: result.trustedDeviceEnrolled },
      201,
    );
  } catch (error) {
    return apiError(error);
  }
}
