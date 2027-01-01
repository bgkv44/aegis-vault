import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  parseIdParam,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { issueAdminAccessLink } from "@/lib/services/users";
import { adminReauthSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const { id } = await context.params;
    const body = await readJson(request, adminReauthSchema, 8_000);
    const result = await issueAdminAccessLink({
      actorId: user.id,
      targetId: parseIdParam(id),
      adminPassword: body.adminPassword,
      headers: request.headers,
    });
    return apiJson({
      inviteUrl: result.inviteUrl,
      expiresAt: result.expiresAt.toISOString(),
      purpose: result.purpose,
    });
  } catch (error) {
    return apiError(error);
  }
}
