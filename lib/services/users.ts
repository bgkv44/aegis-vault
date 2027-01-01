import { randomBytes, randomUUID } from "node:crypto";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { hashLoginPassword } from "@/lib/auth-password";
import { getDb } from "@/lib/db";
import type { Database } from "@/lib/db";
import {
  account,
  category,
  favorite,
  invitation,
  passkey,
  recoveryKeyMetadata,
  session,
  user,
  userRole,
  vault,
  vaultKeyEnvelope,
  vaultRecoveryRequest,
} from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import {
  auditFromRequest,
  recordAudit,
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/lib/services/audit";
import { insertTrustedDeviceInTx } from "@/lib/services/devices";
import { createInvitation, hashInvitationToken, INVITE_TTL_HOURS } from "@/lib/services/invitations";
import type { ActivateAccountInput } from "@/lib/validation";
import { loginPasswordSchema, resetPasswordSchema, usernameSchema } from "@/lib/validation";
import type { AdminUserDTO, UserRoleName } from "@/lib/types";
import type { z } from "zod";

type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function syntheticEmail(username: string): string {
  return `${username}@vault.local`;
}

function roleOf(role: string | null | undefined): UserRoleName {
  return role === "admin" ? "admin" : "user";
}

async function setPasswordHash(tx: DbTransaction, userId: string, passwordHash: string): Promise<void> {
  const updated = await tx
    .update(account)
    .set({ password: passwordHash, updatedAt: new Date() })
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
    .returning({ id: account.id });
  if (updated.length === 0) {
    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
  }
}

async function createUserWithRole(params: {
  username: string;
  role: UserRoleName;
  createdBy: string | null;
  auditHeaders?: Headers;
  forBootstrap?: boolean;
}): Promise<{ userId: string; username: string; inviteUrl: string; expiresAt: Date }> {
  const normalized = usernameSchema.parse(params.username);
  const db = getDb();

  const existing = await db.select({ id: user.id }).from(user).where(eq(user.username, normalized)).limit(1);
  if (existing.length > 0) throw Errors.conflict("Пользователь с таким логином уже существует");

  const randomPassword = randomBytes(32).toString("base64url");
  let createdUserId: string;
  try {
    const result = await auth.api.createUser({
      body: {
        email: syntheticEmail(normalized),
        password: randomPassword,
        name: normalized,
        role: params.role,
        data: { username: normalized },
      },
    });
    createdUserId = result.user.id;
  } catch (error) {
    console.error("users.auth_create_failed", error instanceof Error ? error.name : "unknown");
    throw Errors.badRequest("Не удалось создать пользователя");
  }

  await db.transaction(async (tx) => {
    await tx
      .update(user)
      .set({
        username: normalized,
        name: normalized,
        role: params.role,
        status: "pending",
        emailVerified: true,
        banned: false,
      })
      .where(eq(user.id, createdUserId));
    await tx.insert(userRole).values({ userId: createdUserId, role: params.role }).onConflictDoNothing();
  });

  const invite = await createInvitation({
    userId: createdUserId,
    createdBy: params.createdBy,
    purpose: "activate",
  });

  if (!params.forBootstrap) {
    if (params.auditHeaders) {
      await auditFromRequest(params.auditHeaders, {
        userId: createdUserId,
        actorId: params.createdBy,
        action: "admin.user_created",
        entityType: "user",
        entityId: createdUserId,
        metadata: { targetUsername: normalized, role: params.role, purpose: "activate" },
      });
    } else {
      await recordAudit({
        userId: createdUserId,
        actorId: params.createdBy,
        action: "admin.user_created",
        entityType: "user",
        entityId: createdUserId,
        metadata: { targetUsername: normalized, role: params.role, purpose: "activate" },
      });
    }
  }

  return { userId: createdUserId, username: normalized, inviteUrl: invite.url, expiresAt: invite.expiresAt };
}

export async function createUserByAdmin(params: {
  username: string;
  actorId: string;
  headers: Headers;
}): Promise<{ userId: string; username: string; inviteUrl: string; expiresAt: Date }> {
  return createUserWithRole({
    username: params.username,
    role: "user",
    createdBy: params.actorId,
    auditHeaders: params.headers,
  });
}

/** Used by scripts/bootstrap-admin.ts. The returned link is shown once. */
export async function bootstrapAdmin(username: string): Promise<{
  userId: string;
  username: string;
  inviteUrl: string;
  expiresAt: Date;
  alreadyBootstrapped: boolean;
}> {
  const db = getDb();
  const existingAdmins = await db
    .select({ id: user.id, username: user.username })
    .from(user)
    .where(eq(user.role, "admin"))
    .limit(1);
  if (existingAdmins.length > 0) {
    return {
      userId: existingAdmins[0]!.id,
      username: existingAdmins[0]!.username ?? "",
      inviteUrl: "",
      expiresAt: new Date(),
      alreadyBootstrapped: true,
    };
  }
  const created = await createUserWithRole({
    username,
    role: "admin",
    createdBy: null,
    forBootstrap: true,
  });
  await recordAudit({
    userId: created.userId,
    actorId: null,
    action: "system.admin_bootstrapped",
    entityType: "user",
    entityId: created.userId,
    metadata: { targetUsername: created.username, role: "admin" },
  });
  return { ...created, alreadyBootstrapped: false };
}

export async function verifySessionPassword(password: string, headers: Headers): Promise<boolean> {
  try {
    const result = await auth.api.verifyPassword({ body: { password }, headers });
    return result.status === true;
  } catch {
    return false;
  }
}

export async function assertAdminPassword(password: string, headers: Headers, actorId: string): Promise<void> {
  const rate = await consumeRateLimit(`admin:reauth:${actorId}`, 5, 300);
  if (rate.unavailable) throw Errors.serviceUnavailable("Сервис подтверждения недоступен");
  if (!rate.allowed) throw Errors.rateLimited(rate.retryAfter || 300);
  const ok = await verifySessionPassword(password, headers);
  if (!ok) {
    const meta = getRequestMeta(headers);
    await recordSecurityEvent({
      userId: actorId,
      type: "admin.reauth_failed",
      severity: "warning",
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw Errors.reauthRequired();
  }
}

export async function completeActivation(
  bodyInput: ActivateAccountInput,
  headers: Headers,
): Promise<{ userId: string; username: string; purpose: "activate"; trustedDeviceEnrolled: boolean }> {
  if (!/^[A-Za-z0-9_-]{32,200}$/.test(bodyInput.token)) {
    throw Errors.badRequest("Ссылка приглашения недействительна");
  }
  const passwordHash = await hashLoginPassword(bodyInput.loginPassword);
  const tokenHash = hashInvitationToken(bodyInput.token);
  const db = getDb();
  const now = new Date();
  const meta = getRequestMeta(headers);

  const result = await db.transaction(async (tx) => {
    const consumed = await tx
      .update(invitation)
      .set({ usedAt: now })
      .where(
        and(
          eq(invitation.tokenHash, tokenHash),
          eq(invitation.purpose, "activate"),
          isNull(invitation.usedAt),
          gt(invitation.expiresAt, now),
        ),
      )
      .returning({ id: invitation.id, userId: invitation.userId });
    const invite = consumed[0];
    if (!invite) throw Errors.badRequest("Приглашение недействительно или истекло");

    const targetRows = await tx
      .select({ id: user.id, username: user.username, status: user.status })
      .from(user)
      .where(eq(user.id, invite.userId))
      .limit(1);
    const target = targetRows[0];
    if (!target) throw Errors.badRequest("Приглашение недействительно или истекло");
    if (target.status === "active") throw Errors.conflict("Аккаунт уже активирован");

    const existingVault = await tx.select({ id: vault.id }).from(vault).where(eq(vault.userId, target.id)).limit(1);
    if (existingVault.length > 0) throw Errors.conflict("Хранилище уже создано");

    await setPasswordHash(tx, target.id, passwordHash);
    await tx
      .update(user)
      .set({ status: "active", emailVerified: true, updatedAt: new Date() })
      .where(eq(user.id, target.id));

    await tx.insert(vault).values({ id: bodyInput.vaultId, userId: target.id, keyVerifier: bodyInput.keyVerifier });
    const { masterEnvelope, recoveryEnvelope } = bodyInput;
    await tx.insert(vaultKeyEnvelope).values({
      vaultId: bodyInput.vaultId,
      kdf: masterEnvelope.kdf,
      kdfOpsLimit: masterEnvelope.kdfOpsLimit,
      kdfMemLimit: masterEnvelope.kdfMemLimit,
      kdfParallelism: masterEnvelope.kdfParallelism,
      salt: masterEnvelope.salt,
      nonce: masterEnvelope.nonce,
      ciphertext: masterEnvelope.ciphertext,
      cryptoVersion: masterEnvelope.cryptoVersion,
    });
    await tx.insert(recoveryKeyMetadata).values({
      vaultId: bodyInput.vaultId,
      kdf: recoveryEnvelope.kdf,
      salt: recoveryEnvelope.salt,
      nonce: recoveryEnvelope.nonce,
      ciphertext: recoveryEnvelope.ciphertext,
      cryptoVersion: recoveryEnvelope.cryptoVersion,
    });

    if (bodyInput.defaultCategories.length > 0) {
      await tx.insert(category).values(
        bodyInput.defaultCategories.map((cat) => ({
          id: cat.id,
          userId: target.id,
          parentId: null,
          ciphertext: cat.payload.ciphertext,
          nonce: cat.payload.nonce,
          cryptoVersion: cat.payload.cryptoVersion,
        })),
      );
    }

    let trustedDeviceEnrolled = false;
    if (bodyInput.trustedDevice) {
      await insertTrustedDeviceInTx(tx, {
        userId: target.id,
        input: bodyInput.trustedDevice,
        userAgent: meta.userAgent ?? null,
      });
      trustedDeviceEnrolled = true;
    }

    return { userId: target.id, username: target.username ?? "user", trustedDeviceEnrolled };
  });
  await recordAudit({
    userId: result.userId,
    actorId: result.userId,
    action: "user.activated",
    entityType: "user",
    entityId: result.userId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    metadata: { purpose: "activate" },
  });
  await recordAudit({
    userId: result.userId,
    actorId: result.userId,
    action: "vault.created",
    entityType: "vault",
    entityId: bodyInput.vaultId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (result.trustedDeviceEnrolled && bodyInput.trustedDevice) {
    await recordAudit({
      userId: result.userId,
      actorId: result.userId,
      action: "device.enrolled",
      entityType: "trusted_device",
      entityId: bodyInput.trustedDevice.deviceId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { reason: "device_enrolled", status: "active", source: "activation" },
    });
  }
  return { ...result, purpose: "activate" };
}

export async function completePasswordReset(
  bodyInput: z.infer<typeof resetPasswordSchema>,
  headers: Headers,
): Promise<{ userId: string; username: string; purpose: "reset" }> {
  if (!/^[A-Za-z0-9_-]{32,200}$/.test(bodyInput.token)) {
    throw Errors.badRequest("Ссылка восстановления недействительна");
  }
  const passwordHash = await hashLoginPassword(loginPasswordSchema.parse(bodyInput.loginPassword));
  const tokenHash = hashInvitationToken(bodyInput.token);
  const now = new Date();

  const result = await getDb().transaction(async (tx) => {
    const consumed = await tx
      .update(invitation)
      .set({ usedAt: now })
      .where(
        and(
          eq(invitation.tokenHash, tokenHash),
          eq(invitation.purpose, "reset"),
          isNull(invitation.usedAt),
          gt(invitation.expiresAt, now),
        ),
      )
      .returning({ userId: invitation.userId });
    const invite = consumed[0];
    if (!invite) throw Errors.badRequest("Ссылка восстановления недействительна или истекла");

    const targetRows = await tx
      .select({ id: user.id, username: user.username, status: user.status })
      .from(user)
      .where(eq(user.id, invite.userId))
      .limit(1);
    const target = targetRows[0];
    if (!target) throw Errors.badRequest("Ссылка восстановления недействительна или истекла");

    await setPasswordHash(tx, target.id, passwordHash);
    await tx.delete(session).where(eq(session.userId, target.id));
    if (target.status !== "active") {
      await tx.update(user).set({ status: "active", updatedAt: new Date() }).where(eq(user.id, target.id));
    }
    return { userId: target.id, username: target.username ?? "user" };
  });

  await auditFromRequest(headers, {
    userId: result.userId,
    actorId: result.userId,
    action: "auth.password_reset_completed",
    entityType: "user",
    entityId: result.userId,
    metadata: { purpose: "reset" },
  });
  return { ...result, purpose: "reset" };
}

export async function listUsers(): Promise<AdminUserDTO[]> {
  const db = getDb();
  const now = new Date();
  const rows = await db
    .select({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      status: user.status,
      banned: user.banned,
      banReason: user.banReason,
      twoFactorEnabled: user.twoFactorEnabled,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    })
    .from(user)
    .orderBy(desc(user.createdAt));

  const sessionCounts = await db
    .select({ userId: session.userId, value: count() })
    .from(session)
    .where(gt(session.expiresAt, now))
    .groupBy(session.userId);
  const passkeyCounts = await db
    .select({ userId: passkey.userId, value: count() })
    .from(passkey)
    .groupBy(passkey.userId);
  const sessionMap = new Map(sessionCounts.map((row) => [row.userId, Number(row.value)]));
  const passkeyMap = new Map(passkeyCounts.map((row) => [row.userId, Number(row.value)]));
  const recoveryConfiguredRows = await db
    .select({ userId: vault.userId })
    .from(vault)
    .innerJoin(recoveryKeyMetadata, eq(recoveryKeyMetadata.vaultId, vault.id));
  const recoveryConfigured = new Set(recoveryConfiguredRows.map((row) => row.userId));
  const activeRecoveryRows = await db
    .select({ userId: vaultRecoveryRequest.userId, status: vaultRecoveryRequest.status })
    .from(vaultRecoveryRequest)
    .where(
      and(
        sql`${vaultRecoveryRequest.status} IN ('pending', 'confirmed')`,
        gt(vaultRecoveryRequest.expiresAt, now),
      ),
    );
  const activeRecoveryMap = new Map(
    activeRecoveryRows.map((row) => [
      row.userId,
      row.status === "confirmed" ? ("confirmed" as const) : ("pending" as const),
    ]),
  );

  return rows.map((row) => ({
    id: row.id,
    username: row.username ?? row.name,
    role: roleOf(row.role),
    status: row.status === "active" ? "active" : "pending",
    banned: Boolean(row.banned),
    banReason: row.banReason ?? null,
    twoFactorEnabled: Boolean(row.twoFactorEnabled),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    activeSessions: sessionMap.get(row.id) ?? 0,
    passkeyCount: passkeyMap.get(row.id) ?? 0,
    recoveryConfigured: recoveryConfigured.has(row.id),
    activeRecovery: activeRecoveryMap.get(row.id) ?? null,
  }));
}

export async function getManageableTarget(actorId: string, targetId: string) {
  if (actorId === targetId) throw Errors.forbidden("Нельзя выполнить это действие над собственным аккаунтом");
  const rows = await getDb()
    .select({ id: user.id, username: user.username, name: user.name, role: user.role, status: user.status })
    .from(user)
    .where(eq(user.id, targetId))
    .limit(1);
  const target = rows[0];
  if (!target) throw Errors.notFound("Пользователь не найден");
  if (roleOf(target.role) === "admin") throw Errors.forbidden("Главного администратора нельзя изменить через панель");
  return { ...target, username: target.username ?? target.name };
}

export async function issueAdminAccessLink(params: {
  actorId: string;
  targetId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<{ inviteUrl: string; expiresAt: Date; purpose: "activate" | "reset" }> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const target = await getManageableTarget(params.actorId, params.targetId);
  const db = getDb();

  if (target.status !== "active") {
    const invite = await createInvitation({ userId: target.id, createdBy: params.actorId, purpose: "activate" });
    await auditFromRequest(params.headers, {
      userId: target.id,
      actorId: params.actorId,
      action: "admin.invitation_reissued",
      entityType: "user",
      entityId: target.id,
      metadata: { targetUsername: target.username, purpose: "activate" },
    });
    return { inviteUrl: invite.url, expiresAt: invite.expiresAt, purpose: "activate" };
  }

  const randomPassword = randomBytes(32).toString("base64url");
  const passwordHash = await hashLoginPassword(randomPassword);
  await db.transaction(async (tx) => {
    await setPasswordHash(tx, target.id, passwordHash);
    await tx.delete(session).where(eq(session.userId, target.id));
    await tx
      .update(invitation)
      .set({ usedAt: new Date() })
      .where(and(eq(invitation.userId, target.id), isNull(invitation.usedAt)));
  });
  const invite = await createInvitation({ userId: target.id, createdBy: params.actorId, purpose: "reset" });
  await auditFromRequest(params.headers, {
    userId: target.id,
    actorId: params.actorId,
    action: "admin.password_reset_issued",
    entityType: "user",
    entityId: target.id,
    metadata: { targetUsername: target.username, purpose: "reset", count: INVITE_TTL_HOURS.reset },
  });
  return { inviteUrl: invite.url, expiresAt: invite.expiresAt, purpose: "reset" };
}

export async function setUserBlocked(params: {
  actorId: string;
  targetId: string;
  adminPassword: string;
  action: "block" | "unblock";
  reason?: string;
  headers: Headers;
}): Promise<void> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const target = await getManageableTarget(params.actorId, params.targetId);
  const blocked = params.action === "block";
  const reason = blocked ? params.reason?.slice(0, 200) || "Заблокирован администратором" : null;
  await getDb().transaction(async (tx) => {
    await tx
      .update(user)
      .set({ banned: blocked, banReason: reason, banExpires: null, updatedAt: new Date() })
      .where(eq(user.id, target.id));
    if (blocked) await tx.delete(session).where(eq(session.userId, target.id));
  });
  await auditFromRequest(params.headers, {
    userId: target.id,
    actorId: params.actorId,
    action: blocked ? "admin.user_blocked" : "admin.user_unblocked",
    entityType: "user",
    entityId: target.id,
    metadata: { targetUsername: target.username, reason: params.reason ?? undefined },
  });
  await securityEventFromRequest(params.headers, {
    userId: target.id,
    type: blocked ? "admin.user_blocked" : "admin.user_unblocked",
    severity: "warning",
  });
}

export async function revokeAllUserSessionsByAdmin(params: {
  actorId: string;
  targetId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<number> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const target = await getManageableTarget(params.actorId, params.targetId);
  const deleted = await getDb()
    .delete(session)
    .where(eq(session.userId, target.id))
    .returning({ id: session.id });
  await auditFromRequest(params.headers, {
    userId: target.id,
    actorId: params.actorId,
    action: "admin.sessions_revoked",
    entityType: "user",
    entityId: target.id,
    metadata: { targetUsername: target.username, count: deleted.length },
  });
  return deleted.length;
}

export async function deleteUserByAdmin(params: {
  actorId: string;
  targetId: string;
  adminPassword: string;
  headers: Headers;
}): Promise<void> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const target = await getManageableTarget(params.actorId, params.targetId);
  // Explicit cleanup for polymorphic favorites (no FK to target rows).
  await getDb().transaction(async (tx) => {
    await tx.delete(favorite).where(eq(favorite.userId, target.id));
    await tx.delete(user).where(eq(user.id, target.id));
  });
  await auditFromRequest(params.headers, {
    userId: null,
    actorId: params.actorId,
    action: "admin.user_deleted",
    entityType: "user",
    entityId: target.id,
    metadata: { targetUsername: target.username },
  });
}

export async function countUsers(): Promise<{ total: number; active: number; blocked: number; pending: number }> {
  const db = getDb();
  const rows = await db
    .select({
      total: count(),
      active: sql<number>`count(*) filter (where ${user.banned} = false and ${user.status} = 'active')`,
      blocked: sql<number>`count(*) filter (where ${user.banned} = true)`,
      pending: sql<number>`count(*) filter (where ${user.status} = 'pending')`,
    })
    .from(user);
  const row = rows[0];
  return {
    total: Number(row?.total ?? 0),
    active: Number(row?.active ?? 0),
    blocked: Number(row?.blocked ?? 0),
    pending: Number(row?.pending ?? 0),
  };
}
