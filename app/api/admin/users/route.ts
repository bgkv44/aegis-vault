import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { recordAdminAction } from "@/lib/services/admin";
import { assertAdminPassword, createUserByAdmin, listUsers } from "@/lib/services/users";
import { adminCreateUserSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    return apiJson({ users: await listUsers() });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const body = await readJson(request, adminCreateUserSchema, 8_000);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);
    const created = await createUserByAdmin({ username: body.username, actorId: user.id, headers: request.headers });
    void recordAdminAction;
    return apiJson(
      {
        user: {
          id: created.userId,
          username: created.username,
          role: "user",
          status: "pending",
        },
        inviteUrl: created.inviteUrl,
        expiresAt: created.expiresAt.toISOString(),
      },
      201,
    );
  } catch (error) {
    return apiError(error);
  }
}
