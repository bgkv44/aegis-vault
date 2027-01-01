import { and, desc, eq, gt, ne } from "drizzle-orm";
import { apiError, apiJson, assertSameOrigin, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getDb } from "@/lib/db";
import { session } from "@/lib/db/schema";
import { auditFromRequest } from "@/lib/services/audit";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "account-read", 120, 60);
    const rows = await getDb()
      .select({
        id: session.id,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
      })
      .from(session)
      .where(and(eq(session.userId, user.id), gt(session.expiresAt, new Date())))
      .orderBy(desc(session.createdAt));
    return apiJson({
      sessions: rows.map((row) => ({
        id: row.id,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        current: row.id === sessionId,
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { user, sessionId } = await requireSession(request);
    await enforceUserRateLimit(user.id, "account-write", 30, 60);
    const deleted = await getDb()
      .delete(session)
      .where(and(eq(session.userId, user.id), ne(session.id, sessionId)))
      .returning({ id: session.id });
    await auditFromRequest(request.headers, {
      userId: user.id,
      actorId: user.id,
      action: "auth.other_sessions_revoked",
      entityType: "user",
      entityId: user.id,
      metadata: { count: deleted.length },
    });
    return apiJson({ ok: true, revoked: deleted.length });
  } catch (error) {
    return apiError(error);
  }
}
