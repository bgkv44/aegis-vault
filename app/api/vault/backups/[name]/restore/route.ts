import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, readJson, requireSession } from "@/lib/api";
import { restoreStoredUserBackup } from "@/lib/services/user-backup";
import { userReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "user-backup-restore", 30, 60);
    const { name } = await context.params;
    const body = await readJson(request, userReauthSchema, 8_000);
    const result = await restoreStoredUserBackup({
      userId: user.id,
      name,
      loginPassword: body.loginPassword,
      headers: request.headers,
    });
    return apiJson({ ok: true, ...result });
  } catch (error) {
    return apiError(error);
  }
}
