import { and, eq } from "drizzle-orm";
import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getDb } from "@/lib/db";
import { passkey } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { auditFromRequest } from "@/lib/services/audit";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "account-write", 30, 60);
    const { id } = await context.params;
    if (!id || id.length > 128) throw Errors.notFound("Passkey не найден");
    const deleted = await getDb()
      .delete(passkey)
      .where(and(eq(passkey.id, id), eq(passkey.userId, user.id)))
      .returning({ id: passkey.id });
    if (deleted.length === 0) throw Errors.notFound("Passkey не найден");
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "auth.passkey_removed",
      entityType: "passkey",
      entityId: id,
    });
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
