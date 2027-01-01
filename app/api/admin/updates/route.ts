import {
  apiError,
  apiJson,
  assertSameOrigin,
  enforceUserRateLimit,
  readJson,
  requireAdmin,
} from "@/lib/api";
import { auditFromRequest } from "@/lib/services/audit";
import { getUpdateStatus, requestUpdate } from "@/lib/services/updates";
import { assertAdminPassword } from "@/lib/services/users";
import { adminUpdateRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-read", 120, 60);
    const refresh = new URL(request.url).searchParams.get("refresh") === "1";
    return apiJson(await getUpdateStatus({ refresh }));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireAdmin(request);
    await enforceUserRateLimit(user.id, "admin-write", 60, 60);
    const body = await readJson(request, adminUpdateRequestSchema, 4_000);
    await assertAdminPassword(body.adminPassword, request.headers, user.id);
    const status = await requestUpdate(user.id);
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "admin.update_requested",
      entityType: "system_update",
      entityId: status.latest?.tag ?? "latest",
      metadata: { version: status.latest?.version ?? null },
    });
    return apiJson(status);
  } catch (error) {
    return apiError(error);
  }
}
