import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, readJson, requireSession } from "@/lib/api";
import { listUserBackups, recordUserBackupCreated, storeUserBackup, assertUserBackupPassword } from "@/lib/services/user-backup";
import { userReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "user-backup", 60, 60);
    return apiJson({ backups: await listUserBackups(user.id) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "user-backup", 30, 60);
    const body = await readJson(request, userReauthSchema, 8_000);
    await assertUserBackupPassword(user.id, body.loginPassword, request.headers);
    const backup = await storeUserBackup(user.id);
    await recordUserBackupCreated({ userId: user.id, backup, headers: request.headers });
    return apiJson({ ok: true, backup }, 201);
  } catch (error) {
    return apiError(error);
  }
}
