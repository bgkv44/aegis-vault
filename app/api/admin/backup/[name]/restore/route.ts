import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, readJson, requireAdmin } from "@/lib/api";
import { restoreStoredBackup } from "@/lib/services/backup";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { name } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    const result = await restoreStoredBackup({
      name,
      adminPassword: body.adminPassword,
      actorId: user.id,
      headers: request.headers,
    });
    return apiJson({ ok: true, ...result });
  } catch (error) {
    return apiError(error);
  }
}
