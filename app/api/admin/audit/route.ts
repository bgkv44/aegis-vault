import { apiError, apiJson, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { listAuditLogs, listSecurityEvents } from "@/lib/services/admin";
import { auditQuerySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    const url = new URL(request.url);
    const query = auditQuerySchema.parse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
      userId: url.searchParams.get("userId") ?? undefined,
      action: url.searchParams.get("action") ?? undefined,
    });
    const [logs, events] = await Promise.all([
      listAuditLogs(query),
      query.page === 1 ? listSecurityEvents(30) : Promise.resolve([]),
    ]);
    return apiJson({ ...logs, events });
  } catch (error) {
    return apiError(error);
  }
}
