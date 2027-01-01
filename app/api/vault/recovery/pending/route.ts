import { apiError, apiJson, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getPendingRecovery } from "@/lib/services/recovery";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "recovery-pending", 120, 60);
    const issueToken = new URL(request.url).searchParams.get("issue") === "1";
    const result = await getPendingRecovery({
      userId: user.id,
      issueToken,
      headers: request.headers,
    });
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
