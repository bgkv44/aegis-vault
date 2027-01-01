import { and, count, desc, eq, gt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db";
import { auditLog, note, securityEvent, session, user, vault, vaultItem } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { pingRedis } from "@/lib/redis";
import { auditFromRequest, securityEventFromRequest } from "@/lib/services/audit";
import { assertAdminPassword, countUsers } from "@/lib/services/users";
import type { AdminSessionDTO, AuditLogDTO, SecurityEventDTO } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";

export type DashboardStats = {
  users: { total: number; active: number; blocked: number; pending: number };
  activeSessions: number;
  failedLogins24h: number;
  suspiciousEvents24h: number;
  recentLogins: AuditLogDTO[];
  recentEvents: SecurityEventDTO[];
  service: { database: boolean; redis: boolean };
};

const actor = alias(user, "actor");
const subject = alias(user, "subject");
const eventUser = alias(user, "event_user");

function mapAuditRow(row: {
  log: typeof auditLog.$inferSelect;
  username: string | null;
  actorUsername: string | null;
}): AuditLogDTO {
  return {
    id: row.log.id,
    userId: row.log.userId,
    actorId: row.log.actorId,
    username: row.username,
    actorUsername: row.actorUsername,
    action: row.log.action,
    entityType: row.log.entityType,
    entityId: row.log.entityId,
    ip: row.log.ip,
    userAgent: row.log.userAgent,
    metadata: row.log.metadata,
    createdAt: row.log.createdAt.toISOString(),
  };
}

export async function getDashboardStats(): Promise<DashboardStats> {
  const db = getDb();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const now = new Date();
  const [userCounts, activeSessionsRows, failedRows, suspiciousRows, logins, events, redis] = await Promise.all([
    countUsers(),
    db
      .select({ value: count() })
      .from(session)
      .where(gt(session.expiresAt, now)),
    db
      .select({ value: count() })
      .from(securityEvent)
      .where(and(eq(securityEvent.type, "auth.login_failed"), gt(securityEvent.createdAt, since))),
    db
      .select({ value: count() })
      .from(securityEvent)
      .where(and(sql`${securityEvent.severity} IN ('warning', 'critical')`, gt(securityEvent.createdAt, since))),
    db
      .select({ log: auditLog, username: subject.username, actorUsername: actor.username })
      .from(auditLog)
      .leftJoin(subject, eq(subject.id, auditLog.userId))
      .leftJoin(actor, eq(actor.id, auditLog.actorId))
      .where(eq(auditLog.action, "auth.login"))
      .orderBy(desc(auditLog.createdAt))
      .limit(8),
    db
      .select({ event: securityEvent, username: eventUser.username })
      .from(securityEvent)
      .leftJoin(eventUser, eq(eventUser.id, securityEvent.userId))
      .orderBy(desc(securityEvent.createdAt))
      .limit(8),
    pingRedis(),
  ]);

  let database = true;
  try {
    await db.execute(sql`select 1`);
  } catch {
    database = false;
  }

  return {
    users: userCounts,
    activeSessions: Number(activeSessionsRows[0]?.value ?? 0),
    failedLogins24h: Number(failedRows[0]?.value ?? 0),
    suspiciousEvents24h: Number(suspiciousRows[0]?.value ?? 0),
    recentLogins: logins.map((row) => mapAuditRow(row)),
    recentEvents: events.map((row) => ({
      id: row.event.id,
      userId: row.event.userId,
      username: row.username,
      type: row.event.type,
      severity: row.event.severity,
      ip: row.event.ip,
      userAgent: row.event.userAgent,
      metadata: row.event.metadata,
      createdAt: row.event.createdAt.toISOString(),
    })),
    service: { database, redis: redis.ok },
  };
}

export async function listAdminSessions(currentSessionId: string): Promise<AdminSessionDTO[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: session.id,
      userId: session.userId,
      username: user.username,
      name: user.name,
      ipAddress: session.ipAddress,
      userAgent: session.userAgent,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(gt(session.expiresAt, new Date()))
    .orderBy(desc(session.createdAt))
    .limit(500);
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    username: row.username ?? row.name,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    isCurrent: row.id === currentSessionId,
    current: row.id === currentSessionId,
  }));
}

export async function revokeSessionByAdmin(params: {
  actorId: string;
  currentSessionId: string;
  sessionId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<void> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const db = getDb();
  const rows = await db
    .select({ id: session.id, userId: session.userId, token: session.token })
    .from(session)
    .where(eq(session.id, params.sessionId))
    .limit(1);
  const target = rows[0];
  if (!target) throw Errors.notFound("Сессия не найдена");
  if (target.id === params.currentSessionId) throw Errors.forbidden("Нельзя завершить текущую сессию через панель");
  await db.delete(session).where(eq(session.id, params.sessionId));
  await auditFromRequest(params.headers, {
    userId: target.userId,
    actorId: params.actorId,
    action: "admin.session_revoked",
    entityType: "session",
    entityId: target.id,
    metadata: { count: 1 },
  });
}

export async function listAuditLogs(params: {
  page: number;
  pageSize: number;
  userId?: string;
  action?: string;
}): Promise<{ logs: AuditLogDTO[]; total: number; page: number; pageSize: number }> {
  const db = getDb();
  const conditions = [];
  if (params.userId) conditions.push(eq(auditLog.userId, params.userId));
  if (params.action) conditions.push(eq(auditLog.action, params.action));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const offset = (params.page - 1) * params.pageSize;
  const [rows, totalRows] = await Promise.all([
    db
      .select({ log: auditLog, username: subject.username, actorUsername: actor.username })
      .from(auditLog)
      .leftJoin(subject, eq(subject.id, auditLog.userId))
      .leftJoin(actor, eq(actor.id, auditLog.actorId))
      .where(where)
      .orderBy(desc(auditLog.createdAt))
      .limit(params.pageSize)
      .offset(offset),
    db.select({ value: count() }).from(auditLog).where(where),
  ]);
  return {
    logs: rows.map((row) => mapAuditRow(row)),
    total: Number(totalRows[0]?.value ?? 0),
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function listSecurityEvents(limit = 50): Promise<SecurityEventDTO[]> {
  const rows = await getDb()
    .select({ event: securityEvent, username: eventUser.username })
    .from(securityEvent)
    .leftJoin(eventUser, eq(eventUser.id, securityEvent.userId))
    .orderBy(desc(securityEvent.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map((row) => ({
    id: row.event.id,
    userId: row.event.userId,
    username: row.username,
    type: row.event.type,
    severity: row.event.severity,
    ip: row.event.ip,
    userAgent: row.event.userAgent,
    metadata: row.event.metadata,
    createdAt: row.event.createdAt.toISOString(),
  }));
}

export type SystemStatus = {
  app: { status: "ok"; version: string; environment: string; uptimeSeconds: number; node: string; memoryMb: number };
  database: { status: "ok" | "error"; latencyMs: number; vaults: number; items: number; notes: number; sessions: number };
  redis: { status: "ok" | "error"; latencyMs: number };
  timestamp: string;
};

export async function getSystemStatus(): Promise<SystemStatus> {
  const db = getDb();
  const started = Date.now();
  let databaseOk = true;
  let counts = { vaults: 0, items: 0, notes: 0, sessions: 0 };
  try {
    const [vaults, items, notes, sessions] = await Promise.all([
      db.select({ value: count() }).from(vault),
      db.select({ value: count() }).from(vaultItem),
      db.select({ value: count() }).from(note),
      db.select({ value: count() }).from(session).where(gt(session.expiresAt, new Date())),
    ]);
    counts = {
      vaults: Number(vaults[0]?.value ?? 0),
      items: Number(items[0]?.value ?? 0),
      notes: Number(notes[0]?.value ?? 0),
      sessions: Number(sessions[0]?.value ?? 0),
    };
  } catch {
    databaseOk = false;
  }
  const dbLatency = Date.now() - started;
  const redis = await pingRedis();
  const memory = process.memoryUsage().rss / (1024 * 1024);
  return {
    app: {
      status: "ok",
      version: APP_VERSION,
      environment: process.env.NODE_ENV ?? "unknown",
      uptimeSeconds: Math.round(process.uptime()),
      node: process.version,
      memoryMb: Math.round(memory),
    },
    database: { status: databaseOk ? "ok" : "error", latencyMs: dbLatency, ...counts },
    redis: { status: redis.ok ? "ok" : "error", latencyMs: redis.latencyMs },
    timestamp: new Date().toISOString(),
  };
}

export async function recordAdminAction(params: {
  actorId: string;
  userId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  headers: Headers;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await auditFromRequest(params.headers, {
    userId: params.userId ?? null,
    actorId: params.actorId,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    metadata: params.metadata ?? {},
  });
}

export async function recordSecurity(input: {
  userId?: string | null;
  type: string;
  severity?: "info" | "warning" | "critical";
  headers: Headers;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await securityEventFromRequest(input.headers, {
    userId: input.userId ?? null,
    type: input.type,
    severity: input.severity,
    metadata: input.metadata,
  });
}
