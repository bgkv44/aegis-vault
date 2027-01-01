import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { AppError, Errors } from "@/lib/errors";
import { restoreDatabaseBackup } from "@/lib/services/backup";
import { backupRestoreSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const MAX_BACKUP_BYTES = 100 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Ожидается JSON");
    }
    const lengthHeader = request.headers.get("content-length");
    if (lengthHeader && Number(lengthHeader) > MAX_BACKUP_BYTES) throw Errors.payloadTooLarge();
    let raw: string;
    try {
      raw = await request.text();
    } catch {
      throw Errors.badRequest();
    }
    if (raw.length > MAX_BACKUP_BYTES) throw Errors.payloadTooLarge();
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw Errors.badRequest();
    }
    const body = backupRestoreSchema.parse(json);

    const result = await restoreDatabaseBackup({
      adminPassword: body.adminPassword,
      actorId: user.id,
      backup: body.backup,
      headers: request.headers,
    });
    return apiJson({ ok: true, ...result });
  } catch (error) {
    return apiError(error);
  }
}
