import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, readJson, requireAdmin } from "@/lib/api";
import { auditFromRequest } from "@/lib/services/audit";
import { listStoredBackups, storeDatabaseBackup } from "@/lib/services/backup";
import { assertAdminPassword } from "@/lib/services/users";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-backup", 60, 60);
    return apiJson({ backups: await listStoredBackups() });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-backup", 30, 60);
    const body = await readJson(request, adminReauthSchema, 8_000);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);
    const backup = await storeDatabaseBackup();
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "admin.database_backup",
      entityType: "database",
      metadata: { count: backup.tableCount },
    });
    return apiJson({ ok: true, backup }, 201);
  } catch (error) {
    return apiError(error);
  }
}
