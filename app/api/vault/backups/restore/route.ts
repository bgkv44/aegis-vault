import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireSession } from "@/lib/api";
import { AppError, Errors } from "@/lib/errors";
import { restoreUploadedUserBackup } from "@/lib/services/user-backup";
import { userBackupRestoreSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "user-backup-restore", 30, 60);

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
    const body = userBackupRestoreSchema.parse(json);

    const result = await restoreUploadedUserBackup({
      userId: user.id,
      backup: body.backup,
      sourceName: "uploaded-file",
      loginPassword: body.loginPassword,
      headers: request.headers,
    });
    return apiJson({ ok: true, ...result });
  } catch (error) {
    return apiError(error);
  }
}
