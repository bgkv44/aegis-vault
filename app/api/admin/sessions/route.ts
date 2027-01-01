import { apiError, apiJson, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { listAdminSessions } from "@/lib/services/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user, sessionId } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    return apiJson({ sessions: await listAdminSessions(sessionId) });
  } catch (error) {
    return apiError(error);
  }
}
