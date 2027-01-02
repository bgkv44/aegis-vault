import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireAdmin } from "@/lib/api";
import { AppError, Errors } from "@/lib/errors";
import { adminRestoreUploadedUserBackup } from "@/lib/services/user-backup";
import { assertAdminPassword } from "@/lib/services/users";
import { adminUserBackupRestoreSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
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
    const body = adminUserBackupRestoreSchema.parse(json);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);

    const { id } = await context.params;
    const result = await adminRestoreUploadedUserBackup({
      userId: id,
      actorId: user.id,
      backup: body.backup,
      headers: request.headers,
    });
    return apiJson({ ok: true, ...result });
  } catch (error) {
    return apiError(error);
  }
}
