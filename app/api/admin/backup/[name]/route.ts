import { NO_STORE_HEADERS, apiError, assertSameOrigin, enforceUserRateLimit, readJson, requireAdmin } from "@/lib/api";
import { auditFromRequest } from "@/lib/services/audit";
import { readStoredBackup } from "@/lib/services/backup";
import { assertAdminPassword } from "@/lib/services/users";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-backup", 60, 60);
    const { name } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);
    const { content } = await readStoredBackup(name);
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "admin.database_backup_downloaded",
      entityType: "database",
    });
    return new Response(content, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
