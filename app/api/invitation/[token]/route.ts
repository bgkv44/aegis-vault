import { apiError, apiJson, enforceIpRateLimit } from "@/lib/api";
import { getInvitationInfo } from "@/lib/services/invitations";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    await enforceIpRateLimit(request, "invitation-info", 60, 60);
    const { token } = await context.params;
    const info = await getInvitationInfo(token);
    return apiJson(info);
  } catch (error) {
    return apiError(error);
  }
}
