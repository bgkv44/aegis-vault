import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { auditFromRequest } from "@/lib/services/audit";
import { getPolicy, updatePolicy } from "@/lib/services/policy";
import { assertAdminPassword } from "@/lib/services/users";
import { adminPolicySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    const policy = await getPolicy();
    return apiJson({
      policy: {
        vaultAutoLockMinutes: policy.vaultAutoLockMinutes,
        loginMaxAttempts: policy.loginMaxAttempts,
        loginWindowMinutes: policy.loginWindowMinutes,
        loginLockMinutes: policy.loginLockMinutes,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const body = await readJson(request, adminPolicySchema, 8_000);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);
    const policy = await updatePolicy(
      {
        vaultAutoLockMinutes: body.vaultAutoLockMinutes,
        loginMaxAttempts: body.loginMaxAttempts,
        loginWindowMinutes: body.loginWindowMinutes,
        loginLockMinutes: body.loginLockMinutes,
      },
      user.id,
    );
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "admin.security_policy_updated",
      entityType: "security_policy",
      entityId: "1",
      metadata: {
        count: policy.loginMaxAttempts,
        limit: policy.loginLockMinutes,
      },
    });
    return apiJson({
      policy: {
        vaultAutoLockMinutes: policy.vaultAutoLockMinutes,
        loginMaxAttempts: policy.loginMaxAttempts,
        loginWindowMinutes: policy.loginWindowMinutes,
        loginLockMinutes: policy.loginLockMinutes,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
