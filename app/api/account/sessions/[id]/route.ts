import { and, eq } from "drizzle-orm";
import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getDb } from "@/lib/db";
import { session } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { auditFromRequest } from "@/lib/services/audit";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "account-write", 30, 60);
    const { id } = await context.params;
    const targetId = id.slice(0, 128);
    if (!targetId) throw Errors.notFound("Сессия не найдена");
    if (targetId === sessionId) throw Errors.forbidden("Нельзя завершить текущую сессию — используйте выход из аккаунта");
    const deleted = await getDb()
      .delete(session)
      .where(and(eq(session.id, targetId), eq(session.userId, user.id)))
      .returning({ id: session.id });
    if (!deleted[0]) throw Errors.notFound("Сессия не найдена");
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "auth.session_revoked",
      entityType: "session",
      entityId: targetId,
      metadata: { count: 1 },
    });
    return apiJson({ ok: true, revoked: 1 });
  } catch (error) {
    return apiError(error);
  }
}
