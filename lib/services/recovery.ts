import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db";
import {
  recoveryKeyMetadata,
  session,
  user,
  vault,
  vaultKeyEnvelope,
  vaultRecoveryRequest,
} from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { auditFromRequest, recordAudit, recordSecurityEvent } from "@/lib/services/audit";
import { revokeAllTrustedDevicesInTx } from "@/lib/services/devices";
import { assertAdminPassword, getManageableTarget, verifySessionPassword } from "@/lib/services/users";
import type {
  AdminRecoveryStatusDTO,
  MasterEnvelopeDTO,
  PendingRecoveryDTO,
  RecoveryRequestDTO,
} from "@/lib/types";

export const RECOVERY_REQUEST_TTL_MS = 30 * 60 * 1000;
const ACTIVE_STATUSES = ["pending", "confirmed"] as const;

const initiatorUser = alias(user, "initiator");

type RecoveryRow = typeof vaultRecoveryRequest.$inferSelect;

function isActiveStatus(status: RecoveryRow["status"]): boolean {
  return status === "pending" || status === "confirmed";
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  for (const candidate of [error, (error as { cause?: unknown }).cause]) {
    if (candidate && typeof candidate === "object" && (candidate as { code?: unknown }).code === "23505") {
      return true;
    }
  }
  return false;
}

function createRecoveryToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashRecoveryToken(raw) };
}

function hashRecoveryToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function mapRequest(row: RecoveryRow, initiatorUsername: string | null): RecoveryRequestDTO {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    initiatedBy: { id: row.initiatedBy, username: initiatorUsername },
  };
}

async function markExpired(rows: Array<{ id: string; userId: string }>): Promise<void> {
  for (const row of rows) {
    await recordAudit({
      userId: row.userId,
      actorId: null,
      action: "recovery_expired",
      entityType: "vault_recovery_request",
      entityId: row.id,
      metadata: { requestId: row.id, status: "expired", reason: "ttl_elapsed" },
    });
  }
}

/** Moves active requests whose 30-minute window has elapsed to the terminal `expired` state. */
async function expireStaleRecoveryRequests(userId: string): Promise<number> {
  const now = new Date();
  const expired = await getDb()
    .update(vaultRecoveryRequest)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(vaultRecoveryRequest.userId, userId),
        inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
        lte(vaultRecoveryRequest.expiresAt, now),
      ),
    )
    .returning({ id: vaultRecoveryRequest.id, userId: vaultRecoveryRequest.userId });
  if (expired.length > 0) await markExpired(expired);
  return expired.length;
}

async function getVaultSecurityState(userId: string): Promise<{
  vaultConfigured: boolean;
  recoveryConfigured: boolean;
}> {
  const rows = await getDb()
    .select({
      vaultId: vault.id,
      masterId: vaultKeyEnvelope.id,
      recoveryId: recoveryKeyMetadata.id,
    })
    .from(vault)
    .leftJoin(vaultKeyEnvelope, eq(vaultKeyEnvelope.vaultId, vault.id))
    .leftJoin(recoveryKeyMetadata, eq(recoveryKeyMetadata.vaultId, vault.id))
    .where(eq(vault.userId, userId))
    .limit(1);
  const row = rows[0];
  return {
    vaultConfigured: Boolean(row?.vaultId && row.masterId),
    recoveryConfigured: Boolean(row?.recoveryId),
  };
}

async function initiatorName(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const rows = await getDb()
    .select({ username: user.username, name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return rows[0]?.username ?? rows[0]?.name ?? null;
}

async function verifyCurrentLoginPassword(password: string, headers: Headers, userId: string): Promise<void> {
  const rate = await consumeRateLimit(`recovery:reauth:${userId}`, 5, 300);
  if (rate.unavailable) throw Errors.serviceUnavailable("Сервис подтверждения недоступен");
  if (!rate.allowed) throw Errors.rateLimited(rate.retryAfter || 300);
  const ok = await verifySessionPassword(password, headers);
  if (!ok) {
    const meta = getRequestMeta(headers);
    await recordSecurityEvent({
      userId,
      type: "recovery.reauth_failed",
      severity: "warning",
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await recordAudit({
      userId,
      actorId: userId,
      action: "recovery_failed",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { reason: "reauth_failed", outcome: "denied" },
    });
    throw Errors.reauthRequired();
  }
}

export async function initiateRecovery(params: {
  actorId: string;
  targetId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<RecoveryRequestDTO> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const target = await getManageableTarget(params.actorId, params.targetId);
  const state = await getVaultSecurityState(target.id);
  if (!state.vaultConfigured) throw Errors.badRequest("Хранилище пользователя ещё не настроено");
  if (!state.recoveryConfigured) throw Errors.badRequest("У пользователя не настроен ключ восстановления");

  // The initial token is never delivered; a fresh one is issued to the authenticated owner on demand.
  const { hash: tokenHash } = createRecoveryToken();
  const expiresAt = new Date(Date.now() + RECOVERY_REQUEST_TTL_MS);
  const db = getDb();

  let result: { created: RecoveryRow | null; expired: Array<{ id: string; userId: string }> };
  try {
    result = await db.transaction(async (tx) => {
      const now = new Date();
      const expired = await tx
        .update(vaultRecoveryRequest)
        .set({ status: "expired", updatedAt: now })
        .where(
          and(
            eq(vaultRecoveryRequest.userId, target.id),
            inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
            lte(vaultRecoveryRequest.expiresAt, now),
          ),
        )
        .returning({ id: vaultRecoveryRequest.id, userId: vaultRecoveryRequest.userId });
      const active = await tx
        .select({ id: vaultRecoveryRequest.id })
        .from(vaultRecoveryRequest)
        .where(
          and(
            eq(vaultRecoveryRequest.userId, target.id),
            inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
          ),
        )
        .limit(1);
      if (active.length > 0) return { created: null, expired };
      const inserted = await tx
        .insert(vaultRecoveryRequest)
        .values({
          userId: target.id,
          initiatedBy: params.actorId,
          status: "pending",
          tokenHash,
          expiresAt,
        })
        .returning();
      return { created: inserted[0]!, expired };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw Errors.conflict("Активная заявка на восстановление уже существует");
    throw error;
  }

  await markExpired(result.expired);
  if (!result.created) throw Errors.conflict("Активная заявка на восстановление уже существует");

  await auditFromRequest(params.headers, {
    userId: target.id,
    actorId: params.actorId,
    action: "admin_recovery_initiated",
    entityType: "vault_recovery_request",
    entityId: result.created.id,
    metadata: {
      requestId: result.created.id,
      targetUsername: target.username,
      status: "pending",
      reason: "admin_initiated",
    },
  });
  return mapRequest(result.created, target.username);
}

export async function getAdminRecoveryStatus(params: {
  actorId: string;
  targetId: string;
}): Promise<AdminRecoveryStatusDTO> {
  const target = await getManageableTarget(params.actorId, params.targetId);
  await expireStaleRecoveryRequests(target.id);
  const db = getDb();
  const [state, rows, completedRows] = await Promise.all([
    getVaultSecurityState(target.id),
    db
      .select({
        request: vaultRecoveryRequest,
        initiatorUsername: initiatorUser.username,
        initiatorName: initiatorUser.name,
      })
      .from(vaultRecoveryRequest)
      .leftJoin(initiatorUser, eq(initiatorUser.id, vaultRecoveryRequest.initiatedBy))
      .where(eq(vaultRecoveryRequest.userId, target.id))
      .orderBy(desc(vaultRecoveryRequest.createdAt))
      .limit(30),
    db
      .select({ completedAt: vaultRecoveryRequest.completedAt })
      .from(vaultRecoveryRequest)
      .where(and(eq(vaultRecoveryRequest.userId, target.id), eq(vaultRecoveryRequest.status, "completed")))
      .orderBy(desc(vaultRecoveryRequest.completedAt))
      .limit(1),
  ]);

  const history = rows.map((row) => mapRequest(row.request, row.initiatorUsername ?? row.initiatorName ?? null));
  const activeRequest =
    history.find(
      (request) => isActiveStatus(request.status) && new Date(request.expiresAt).getTime() > Date.now(),
    ) ?? null;
  return {
    vaultConfigured: state.vaultConfigured,
    recoveryConfigured: state.recoveryConfigured,
    activeRequest,
    lastCompletedAt: completedRows[0]?.completedAt?.toISOString() ?? null,
    history,
  };
}

export async function getAdminRecoveryRequest(params: { requestId: string }): Promise<RecoveryRequestDTO> {
  const rows = await getDb()
    .select({
      request: vaultRecoveryRequest,
      initiatorUsername: initiatorUser.username,
      initiatorName: initiatorUser.name,
    })
    .from(vaultRecoveryRequest)
    .leftJoin(initiatorUser, eq(initiatorUser.id, vaultRecoveryRequest.initiatedBy))
    .where(eq(vaultRecoveryRequest.id, params.requestId))
    .limit(1);
  const row = rows[0];
  if (!row) throw Errors.notFound("Заявка не найдена");

  const username = row.initiatorUsername ?? row.initiatorName ?? null;
  if (isActiveStatus(row.request.status) && row.request.expiresAt.getTime() <= Date.now()) {
    await expireStaleRecoveryRequests(row.request.userId);
    return mapRequest({ ...row.request, status: "expired" }, username);
  }
  return mapRequest(row.request, username);
}

export async function cancelRecoveryByAdmin(params: {
  actorId: string;
  requestId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<RecoveryRequestDTO> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const existing = await getDb()
    .select()
    .from(vaultRecoveryRequest)
    .where(eq(vaultRecoveryRequest.id, params.requestId))
    .limit(1);
  if (!existing[0]) throw Errors.notFound("Заявка не найдена");
  await expireStaleRecoveryRequests(existing[0].userId);

  const now = new Date();
  const updated = await getDb()
    .update(vaultRecoveryRequest)
    .set({ status: "cancelled", cancelledAt: now, updatedAt: now })
    .where(
      and(
        eq(vaultRecoveryRequest.id, params.requestId),
        inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
        gt(vaultRecoveryRequest.expiresAt, now),
      ),
    )
    .returning();
  const row = updated[0];
  if (!row) throw Errors.conflict("Заявка уже завершена или недействительна");

  await auditFromRequest(params.headers, {
    userId: row.userId,
    actorId: params.actorId,
    action: "recovery_cancelled",
    entityType: "vault_recovery_request",
    entityId: row.id,
    metadata: { requestId: row.id, status: "cancelled", reason: "admin_cancelled" },
  });
  return mapRequest(row, await initiatorName(row.initiatedBy));
}

export async function getPendingRecovery(params: {
  userId: string;
  issueToken: boolean;
  headers: Headers;
}): Promise<PendingRecoveryDTO> {
  await expireStaleRecoveryRequests(params.userId);
  const db = getDb();
  const [state, rows] = await Promise.all([
    getVaultSecurityState(params.userId),
    db
      .select({
        request: vaultRecoveryRequest,
        initiatorUsername: initiatorUser.username,
        initiatorName: initiatorUser.name,
      })
      .from(vaultRecoveryRequest)
      .leftJoin(initiatorUser, eq(initiatorUser.id, vaultRecoveryRequest.initiatedBy))
      .where(
        and(
          eq(vaultRecoveryRequest.userId, params.userId),
          inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
          gt(vaultRecoveryRequest.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(vaultRecoveryRequest.createdAt))
      .limit(1),
  ]);
  const row = rows[0];
  if (!row) return { request: null, ...state };

  let token: string | undefined;
  if (params.issueToken && row.request.status === "pending") {
    // Deliver a fresh one-time token to the authenticated owner. Only its hash is stored.
    const created = createRecoveryToken();
    const updated = await db
      .update(vaultRecoveryRequest)
      .set({ tokenHash: created.hash, updatedAt: new Date() })
      .where(
        and(
          eq(vaultRecoveryRequest.id, row.request.id),
          eq(vaultRecoveryRequest.status, "pending"),
          gt(vaultRecoveryRequest.expiresAt, new Date()),
        ),
      )
      .returning({ id: vaultRecoveryRequest.id });
    if (updated.length > 0) token = created.raw;
  }

  if (!row.request.notifiedAt) {
    const notified = await db
      .update(vaultRecoveryRequest)
      .set({ notifiedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(vaultRecoveryRequest.id, row.request.id), sql`${vaultRecoveryRequest.notifiedAt} IS NULL`))
      .returning({ id: vaultRecoveryRequest.id });
    if (notified.length > 0) {
      const meta = getRequestMeta(params.headers);
      await recordAudit({
        userId: params.userId,
        actorId: row.request.initiatedBy,
        action: "recovery_user_notified",
        entityType: "vault_recovery_request",
        entityId: row.request.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { requestId: row.request.id, status: row.request.status, source: "in_app" },
      });
    }
  }

  const dto = mapRequest(row.request, row.initiatorUsername ?? row.initiatorName ?? null);
  if (token) dto.token = token;
  return { request: dto, ...state };
}

export async function confirmRecovery(params: {
  userId: string;
  requestId: string;
  token: string;
  loginPassword: string;
  headers: Headers;
}): Promise<RecoveryRequestDTO> {
  const existing = await getDb()
    .select({
      request: vaultRecoveryRequest,
      initiatorUsername: initiatorUser.username,
      initiatorName: initiatorUser.name,
    })
    .from(vaultRecoveryRequest)
    .leftJoin(initiatorUser, eq(initiatorUser.id, vaultRecoveryRequest.initiatedBy))
    .where(eq(vaultRecoveryRequest.id, params.requestId))
    .limit(1);
  const row = existing[0];
  // Do not reveal whether another user's request exists.
  if (!row || row.request.userId !== params.userId) throw Errors.notFound("Заявка не найдена");

  await verifyCurrentLoginPassword(params.loginPassword, params.headers, params.userId);
  await expireStaleRecoveryRequests(params.userId);

  const now = new Date();
  const updated = await getDb()
    .update(vaultRecoveryRequest)
    .set({ status: "confirmed", confirmedAt: now, updatedAt: now })
    .where(
      and(
        eq(vaultRecoveryRequest.id, params.requestId),
        eq(vaultRecoveryRequest.userId, params.userId),
        eq(vaultRecoveryRequest.status, "pending"),
        eq(vaultRecoveryRequest.tokenHash, hashRecoveryToken(params.token)),
        gt(vaultRecoveryRequest.expiresAt, now),
      ),
    )
    .returning();
  const confirmed = updated[0];
  if (!confirmed) {
    await recordAudit({
      userId: params.userId,
      actorId: params.userId,
      action: "recovery_failed",
      entityType: "vault_recovery_request",
      entityId: params.requestId,
      metadata: { requestId: params.requestId, reason: "invalid_or_expired_request", outcome: "denied" },
    });
    throw Errors.badRequest("Заявка недействительна или истекла");
  }

  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "recovery_confirmed",
    entityType: "vault_recovery_request",
    entityId: confirmed.id,
    metadata: { requestId: confirmed.id, status: "confirmed", reason: "user_confirmed" },
  });
  return mapRequest(confirmed, row.initiatorUsername ?? row.initiatorName ?? null);
}

export async function cancelRecoveryByUser(params: {
  userId: string;
  requestId: string;
  headers: Headers;
}): Promise<RecoveryRequestDTO> {
  const rows = await getDb()
    .select({
      request: vaultRecoveryRequest,
      initiatorUsername: initiatorUser.username,
      initiatorName: initiatorUser.name,
    })
    .from(vaultRecoveryRequest)
    .leftJoin(initiatorUser, eq(initiatorUser.id, vaultRecoveryRequest.initiatedBy))
    .where(eq(vaultRecoveryRequest.id, params.requestId))
    .limit(1);
  const row = rows[0];
  if (!row || row.request.userId !== params.userId) throw Errors.notFound("Заявка не найдена");
  await expireStaleRecoveryRequests(params.userId);

  const now = new Date();
  const updated = await getDb()
    .update(vaultRecoveryRequest)
    .set({ status: "cancelled", cancelledAt: now, updatedAt: now })
    .where(
      and(
        eq(vaultRecoveryRequest.id, params.requestId),
        eq(vaultRecoveryRequest.userId, params.userId),
        inArray(vaultRecoveryRequest.status, [...ACTIVE_STATUSES]),
        gt(vaultRecoveryRequest.expiresAt, now),
      ),
    )
    .returning();
  const cancelled = updated[0];
  if (!cancelled) throw Errors.conflict("Заявка уже завершена или недействительна");

  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "recovery_cancelled",
    entityType: "vault_recovery_request",
    entityId: cancelled.id,
    metadata: { requestId: cancelled.id, status: "cancelled", reason: "user_rejected" },
  });
  return mapRequest(cancelled, row.initiatorUsername ?? row.initiatorName ?? null);
}

type CompleteTxResult =
  | { ok: true; keyVersion: number; revokedSessions: number; revokedDeviceIds: string[] }
  | { ok: false; reason: "expired"; expiredNow: boolean }
  | { ok: false; reason: "not_confirmed" | "already_completed" | "key_version_changed" };

export async function completeRecovery(params: {
  userId: string;
  sessionId: string;
  requestId: string;
  masterEnvelope: MasterEnvelopeDTO;
  expectedKeyVersion: number;
  headers: Headers;
}): Promise<{ keyVersion: number; revokedSessions: number; revokedDevices: number }> {
  const db = getDb();
  const result = await db.transaction(async (tx): Promise<CompleteTxResult> => {
    const lockedRows = await tx
      .select()
      .from(vaultRecoveryRequest)
      .where(eq(vaultRecoveryRequest.id, params.requestId))
      .for("update");
    const request = lockedRows[0];
    if (!request || request.userId !== params.userId) throw Errors.notFound("Заявка не найдена");

    const now = new Date();
    if (request.status === "completed") return { ok: false, reason: "already_completed" };
    if (request.status === "expired") return { ok: false, reason: "expired", expiredNow: false };
    if (isActiveStatus(request.status) && request.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(vaultRecoveryRequest)
        .set({ status: "expired", updatedAt: now })
        .where(eq(vaultRecoveryRequest.id, request.id));
      return { ok: false, reason: "expired", expiredNow: true };
    }
    if (request.status !== "confirmed") return { ok: false, reason: "not_confirmed" };

    const vaultRows = await tx
      .select({ id: vault.id, keyVersion: vault.keyVersion })
      .from(vault)
      .where(eq(vault.userId, params.userId))
      .limit(1)
      .for("update");
    const targetVault = vaultRows[0];
    if (!targetVault) throw Errors.notFound("Хранилище не найдено");
    if (targetVault.keyVersion !== params.expectedKeyVersion) {
      await tx
        .update(vaultRecoveryRequest)
        .set({ status: "failed", updatedAt: now })
        .where(eq(vaultRecoveryRequest.id, request.id));
      return { ok: false, reason: "key_version_changed" };
    }

    const envelopeUpdated = await tx
      .update(vaultKeyEnvelope)
      .set({
        kdf: params.masterEnvelope.kdf,
        kdfOpsLimit: params.masterEnvelope.kdfOpsLimit,
        kdfMemLimit: params.masterEnvelope.kdfMemLimit,
        kdfParallelism: params.masterEnvelope.kdfParallelism,
        salt: params.masterEnvelope.salt,
        nonce: params.masterEnvelope.nonce,
        ciphertext: params.masterEnvelope.ciphertext,
        cryptoVersion: params.masterEnvelope.cryptoVersion,
        updatedAt: now,
      })
      .where(eq(vaultKeyEnvelope.vaultId, targetVault.id))
      .returning({ id: vaultKeyEnvelope.id });
    if (envelopeUpdated.length !== 1) throw Errors.notFound("Ключевой конверт хранилища не найден");
    const bumped = await tx
      .update(vault)
      .set({ keyVersion: targetVault.keyVersion + 1, updatedAt: now })
      .where(eq(vault.id, targetVault.id))
      .returning({ keyVersion: vault.keyVersion });
    await tx
      .update(vaultRecoveryRequest)
      .set({ status: "completed", completedAt: now, updatedAt: now })
      .where(eq(vaultRecoveryRequest.id, request.id));
    const revoked = await tx
      .delete(session)
      .where(and(eq(session.userId, params.userId), ne(session.id, params.sessionId)))
      .returning({ id: session.id });
    const revokedDeviceIds = await revokeAllTrustedDevicesInTx(tx, params.userId, now);

    return {
      ok: true,
      keyVersion: bumped[0]?.keyVersion ?? targetVault.keyVersion + 1,
      revokedSessions: revoked.length,
      revokedDeviceIds,
    };
  });

  if (!result.ok) {
    if (result.reason === "expired") {
      if (result.expiredNow) {
        await auditFromRequest(params.headers, {
          userId: params.userId,
          actorId: params.userId,
          action: "recovery_expired",
          entityType: "vault_recovery_request",
          entityId: params.requestId,
          metadata: { requestId: params.requestId, status: "expired", reason: "ttl_elapsed" },
        });
      }
      throw Errors.badRequest("Срок действия заявки истёк");
    }
    await auditFromRequest(params.headers, {
      userId: params.userId,
      actorId: params.userId,
      action: "recovery_failed",
      entityType: "vault_recovery_request",
      entityId: params.requestId,
      metadata: {
        requestId: params.requestId,
        reason: result.reason,
        outcome: "denied",
        ...(result.reason === "key_version_changed" ? { status: "failed" } : {}),
      },
    });
    if (result.reason === "key_version_changed") {
      throw Errors.conflict("Мастер-пароль уже был изменён. Запросите новое восстановление.");
    }
    throw Errors.conflict(
      result.reason === "already_completed" ? "Заявка уже завершена" : "Заявка ещё не подтверждена",
    );
  }

  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "recovery_completed",
    entityType: "vault_recovery_request",
    entityId: params.requestId,
    metadata: {
      requestId: params.requestId,
      status: "completed",
      count: result.revokedSessions,
    },
  });
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "vault_key_rewrapped",
    entityType: "vault",
    entityId: params.requestId,
    metadata: { requestId: params.requestId, status: "completed" },
  });
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "master_password_changed",
    entityType: "vault",
    entityId: params.requestId,
    metadata: { requestId: params.requestId, status: "completed", source: "recovery" },
  });
  for (const deviceId of result.revokedDeviceIds) {
    await auditFromRequest(params.headers, {
      userId: params.userId,
      actorId: params.userId,
      action: "device.revoked",
      entityType: "trusted_device",
      entityId: deviceId,
      metadata: { reason: "recovery_completed", status: "revoked" },
    });
  }
  return {
    keyVersion: result.keyVersion,
    revokedSessions: result.revokedSessions,
    revokedDevices: result.revokedDeviceIds.length,
  };
}
