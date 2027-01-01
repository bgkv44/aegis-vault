import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from "node:crypto";
import { and, desc, eq, inArray, isNull, lte, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  session,
  trustedDevice,
  trustedDeviceChallenge,
  trustedDeviceEnvelope,
  trustedDeviceSession,
  vault,
} from "@/lib/db/schema";
import { getAppUrl } from "@/lib/env";
import { Errors } from "@/lib/errors";
import { DEVICE_CHALLENGE_PURPOSE, DEVICE_CHALLENGE_TTL_SECONDS } from "@/lib/crypto/constants";
import { deviceChallengeMessage } from "@/lib/device-auth";
import { getRequestMeta } from "@/lib/request";
import { auditFromRequest, recordAudit } from "@/lib/services/audit";
import type { DbTransaction } from "@/lib/services/tx";
import type { DeviceChallengeDTO, DeviceUnlockDTO, TrustedDeviceDTO } from "@/lib/types";
import { describeUserAgent } from "@/lib/user-agent";
import type { trustedDeviceEnrollmentSchema } from "@/lib/validation";
import type { z } from "zod";

type EnrollmentInput = z.infer<typeof trustedDeviceEnrollmentSchema>;
type DeviceRow = typeof trustedDevice.$inferSelect;
type EnvelopeRow = typeof trustedDeviceEnvelope.$inferSelect;

function mapDevice(row: DeviceRow): TrustedDeviceDTO {
  return {
    id: row.id,
    name: row.name,
    browser: row.browser,
    os: row.os,
    algorithm: row.algorithm,
    status: row.status,
    enrolledAt: row.enrolledAt.toISOString(),
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

function mapEnvelope(row: EnvelopeRow): DeviceUnlockDTO["envelope"] {
  if (row.algorithm !== "AES-256-GCM") throw Errors.badRequest("Неподдерживаемый алгоритм конверта устройства");
  return {
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    algorithm: "AES-256-GCM",
    keyVersion: row.keyVersion,
  };
}

function hashChallenge(challenge: string): string {
  return createHash("sha256").update(challenge, "utf8").digest("hex");
}

async function deleteDeviceArtifacts(tx: DbTransaction, deviceId: string): Promise<void> {
  await tx.delete(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, deviceId));
  await tx.delete(trustedDeviceChallenge).where(eq(trustedDeviceChallenge.deviceId, deviceId));
  await tx.delete(trustedDeviceSession).where(eq(trustedDeviceSession.deviceId, deviceId));
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  for (const candidate of [error, (error as { cause?: unknown }).cause]) {
    if (candidate && typeof candidate === "object" && (candidate as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

function assertValidPublicKey(publicKey: string): void {
  let valid = false;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64url"), format: "der", type: "spki" });
    valid = key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    valid = false;
  }
  if (!valid) throw Errors.badRequest("Некорректный публичный ключ устройства");
}

/** Inserts a trusted device registration and its device-specific Vault Key envelope inside a transaction. */
export async function insertTrustedDeviceInTx(
  tx: DbTransaction,
  params: { userId: string; input: EnrollmentInput; userAgent: string | null },
): Promise<TrustedDeviceDTO> {
  const vaultRows = await tx
    .select({ id: vault.id, keyVersion: vault.keyVersion })
    .from(vault)
    .where(eq(vault.userId, params.userId))
    .limit(1);
  const targetVault = vaultRows[0];
  if (!targetVault) throw Errors.notFound("Хранилище не найдено");
  if (params.input.envelope.keyVersion !== targetVault.keyVersion) {
    throw Errors.badRequest("Версия ключа устройства не совпадает с версией хранилища");
  }
  assertValidPublicKey(params.input.publicKey);

  const existing = await tx
    .select({ id: trustedDevice.id })
    .from(trustedDevice)
    .where(eq(trustedDevice.id, params.input.deviceId))
    .limit(1);
  if (existing[0]) throw Errors.conflict("Устройство с таким ID уже зарегистрировано");

  const now = new Date();
  const info = describeUserAgent(params.userAgent);
  const name = (params.input.name?.trim() || info.title).slice(0, 60);
  const inserted = await tx
    .insert(trustedDevice)
    .values({
      id: params.input.deviceId,
      userId: params.userId,
      publicKey: params.input.publicKey,
      algorithm: params.input.algorithm,
      name,
      browser: info.browser,
      os: info.os,
      userAgent: params.userAgent?.slice(0, 300) ?? null,
      status: "active",
      enrolledAt: now,
    })
    .returning();
  const device = inserted[0]!;
  await tx.insert(trustedDeviceEnvelope).values({
    deviceId: device.id,
    userId: params.userId,
    vaultId: targetVault.id,
    ciphertext: params.input.envelope.ciphertext,
    nonce: params.input.envelope.nonce,
    algorithm: params.input.envelope.algorithm,
    keyVersion: params.input.envelope.keyVersion,
    createdAt: now,
  });
  return mapDevice(device);
}

export async function enrollDevice(params: {
  userId: string;
  sessionId: string;
  input: EnrollmentInput;
  headers: Headers;
}): Promise<TrustedDeviceDTO> {
  const meta = getRequestMeta(params.headers);
  let device: TrustedDeviceDTO;
  try {
    device = await getDb().transaction(async (tx) => {
      const created = await insertTrustedDeviceInTx(tx, {
        userId: params.userId,
        input: params.input,
        userAgent: meta.userAgent ?? null,
      });
      await tx
        .insert(trustedDeviceSession)
        .values({
          deviceId: created.id,
          sessionId: params.sessionId,
          userId: params.userId,
          lastVerifiedAt: new Date(),
        })
        .onConflictDoNothing();
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw Errors.conflict("Устройство уже зарегистрировано");
    throw error;
  }
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "device.enrolled",
    entityType: "trusted_device",
    entityId: device.id,
    metadata: { reason: "device_enrolled", status: "active", source: "settings" },
  });
  return device;
}

export async function listUserDevices(userId: string): Promise<TrustedDeviceDTO[]> {
  const rows = await getDb()
    .select()
    .from(trustedDevice)
    .where(eq(trustedDevice.userId, userId))
    .orderBy(desc(trustedDevice.enrolledAt));
  return rows.map(mapDevice);
}

export async function renameDevice(params: {
  userId: string;
  deviceId: string;
  name: string;
  headers: Headers;
}): Promise<TrustedDeviceDTO> {
  const updated = await getDb()
    .update(trustedDevice)
    .set({ name: params.name.trim().slice(0, 60), updatedAt: new Date() })
    .where(and(eq(trustedDevice.id, params.deviceId), eq(trustedDevice.userId, params.userId)))
    .returning();
  const device = updated[0];
  if (!device) throw Errors.notFound("Устройство не найдено");
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "device.renamed",
    entityType: "trusted_device",
    entityId: device.id,
    metadata: { reason: "user_renamed", status: device.status },
  });
  return mapDevice(device);
}

export async function disableDevice(params: {
  userId: string;
  deviceId: string;
  headers: Headers;
}): Promise<TrustedDeviceDTO> {
  const result = await getDb().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(trustedDevice)
      .where(and(eq(trustedDevice.id, params.deviceId), eq(trustedDevice.userId, params.userId)))
      .limit(1)
      .for("update");
    const device = rows[0];
    if (!device) throw Errors.notFound("Устройство не найдено");
    if (device.status === "revoked") throw Errors.conflict("Устройство уже отозвано");
    if (device.status === "disabled") return { device, changed: false };
    const now = new Date();
    const updated = await tx
      .update(trustedDevice)
      .set({ status: "disabled", updatedAt: now })
      .where(eq(trustedDevice.id, device.id))
      .returning();
    await deleteDeviceArtifacts(tx, device.id);
    return { device: updated[0]!, changed: true };
  });
  if (result.changed) {
    await auditFromRequest(params.headers, {
      userId: params.userId,
      actorId: params.userId,
      action: "device.disabled",
      entityType: "trusted_device",
      entityId: result.device.id,
      metadata: { reason: "user_disabled", status: "disabled" },
    });
  }
  return mapDevice(result.device);
}

export async function revokeDevice(params: {
  userId: string;
  deviceId: string;
  currentSessionId: string;
  headers: Headers;
}): Promise<{ device: TrustedDeviceDTO; revokedSessions: number }> {
  const result = await getDb().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(trustedDevice)
      .where(and(eq(trustedDevice.id, params.deviceId), eq(trustedDevice.userId, params.userId)))
      .limit(1)
      .for("update");
    const device = rows[0];
    if (!device) throw Errors.notFound("Устройство не найдено");
    if (device.status === "revoked") return { device, revokedSessions: 0, changed: false };

    const linked = await tx
      .select({ sessionId: trustedDeviceSession.sessionId })
      .from(trustedDeviceSession)
      .where(and(eq(trustedDeviceSession.deviceId, device.id), eq(trustedDeviceSession.userId, params.userId)));
    const linkedSessionIds = linked.map((row) => row.sessionId).filter((id) => id !== params.currentSessionId);
    const now = new Date();
    const updated = await tx
      .update(trustedDevice)
      .set({ status: "revoked", revokedAt: now, updatedAt: now })
      .where(eq(trustedDevice.id, device.id))
      .returning();
    await deleteDeviceArtifacts(tx, device.id);

    let revokedSessions = 0;
    if (linkedSessionIds.length > 0) {
      const deleted = await tx
        .delete(session)
        .where(and(eq(session.userId, params.userId), inArray(session.id, linkedSessionIds)))
        .returning({ id: session.id });
      revokedSessions = deleted.length;
    }
    return { device: updated[0]!, revokedSessions, changed: true };
  });
  if (result.changed) {
    await auditFromRequest(params.headers, {
      userId: params.userId,
      actorId: params.userId,
      action: "device.revoked",
      entityType: "trusted_device",
      entityId: result.device.id,
      metadata: { reason: "user_revoked", status: "revoked", count: result.revokedSessions },
    });
  }
  return { device: mapDevice(result.device), revokedSessions: result.revokedSessions };
}

/** Revokes every non-revoked trusted device and removes device envelopes, challenges and session links. */
export async function revokeAllTrustedDevicesInTx(
  tx: DbTransaction,
  userId: string,
  now: Date,
): Promise<string[]> {
  const revoked = await tx
    .update(trustedDevice)
    .set({ status: "revoked", revokedAt: now, updatedAt: now })
    .where(and(eq(trustedDevice.userId, userId), ne(trustedDevice.status, "revoked")))
    .returning({ id: trustedDevice.id });
  await tx.delete(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.userId, userId));
  await tx.delete(trustedDeviceChallenge).where(eq(trustedDeviceChallenge.userId, userId));
  await tx.delete(trustedDeviceSession).where(eq(trustedDeviceSession.userId, userId));
  return revoked.map((row) => row.id);
}

export async function createDeviceChallenge(params: {
  userId: string;
  deviceId: string;
  sessionId: string;
}): Promise<DeviceChallengeDTO> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + DEVICE_CHALLENGE_TTL_SECONDS * 1000);
  const origin = new URL(getAppUrl()).origin;
  const challenge = randomBytes(32).toString("base64url");
  const challengeHash = hashChallenge(challenge);

  const inserted = await getDb().transaction(async (tx) => {
    // Lock the device row so a challenge cannot be issued while the device is being disabled or revoked.
    const rows = await tx
      .select()
      .from(trustedDevice)
      .where(and(eq(trustedDevice.id, params.deviceId), eq(trustedDevice.userId, params.userId)))
      .limit(1)
      .for("update");
    const device = rows[0];
    if (!device) throw Errors.notFound("Устройство не найдено");
    if (device.status !== "active" || device.revokedAt) {
      throw Errors.forbidden("Автоматическая разблокировка отключена для этого устройства");
    }
    const envelopeRows = await tx
      .select({ id: trustedDeviceEnvelope.id })
      .from(trustedDeviceEnvelope)
      .where(and(eq(trustedDeviceEnvelope.deviceId, device.id), eq(trustedDeviceEnvelope.userId, params.userId)))
      .limit(1);
    if (!envelopeRows[0]) throw Errors.forbidden("Ключ устройства не зарегистрирован");

    await tx
      .delete(trustedDeviceChallenge)
      .where(and(eq(trustedDeviceChallenge.userId, params.userId), lte(trustedDeviceChallenge.expiresAt, now)));
    const created = await tx
      .insert(trustedDeviceChallenge)
      .values({
        deviceId: device.id,
        userId: params.userId,
        sessionId: params.sessionId,
        purpose: DEVICE_CHALLENGE_PURPOSE,
        origin,
        challengeHash,
        expiresAt,
      })
      .returning({ id: trustedDeviceChallenge.id, expiresAt: trustedDeviceChallenge.expiresAt });
    return created[0]!;
  });

  return {
    challengeId: inserted.id,
    challenge,
    expiresAt: inserted.expiresAt.toISOString(),
    origin,
    purpose: DEVICE_CHALLENGE_PURPOSE,
    sessionId: params.sessionId,
  };
}

type VerifyResult =
  | { ok: true; unlock: DeviceUnlockDTO }
  | {
      ok: false;
      reason:
        | "not_found"
        | "revoked"
        | "envelope_missing"
        | "invalid_request"
        | "expired"
        | "replayed"
        | "invalid_signature";
    };

export async function verifyDeviceChallenge(params: {
  userId: string;
  deviceId: string;
  sessionId: string;
  challengeId: string;
  challenge: string;
  signature: string;
  headers: Headers;
}): Promise<DeviceUnlockDTO> {
  const expectedOrigin = new URL(getAppUrl()).origin;
  const expectedHash = hashChallenge(params.challenge);
  const result = await getDb().transaction(async (tx): Promise<VerifyResult> => {
    const deviceRows = await tx
      .select()
      .from(trustedDevice)
      .where(and(eq(trustedDevice.id, params.deviceId), eq(trustedDevice.userId, params.userId)))
      .limit(1)
      .for("update");
    const device = deviceRows[0];
    if (!device) return { ok: false, reason: "not_found" };
    if (device.status !== "active" || device.revokedAt) return { ok: false, reason: "revoked" };

    const envelopeRows = await tx
      .select()
      .from(trustedDeviceEnvelope)
      .where(and(eq(trustedDeviceEnvelope.deviceId, device.id), eq(trustedDeviceEnvelope.userId, params.userId)))
      .limit(1);
    const envelope = envelopeRows[0];
    if (!envelope) return { ok: false, reason: "envelope_missing" };

    const challengeRows = await tx
      .select()
      .from(trustedDeviceChallenge)
      .where(
        and(
          eq(trustedDeviceChallenge.id, params.challengeId),
          eq(trustedDeviceChallenge.userId, params.userId),
          eq(trustedDeviceChallenge.deviceId, device.id),
        ),
      )
      .limit(1)
      .for("update");
    const challengeRow = challengeRows[0];
    if (!challengeRow) return { ok: false, reason: "invalid_request" };
    if (challengeRow.consumedAt) return { ok: false, reason: "replayed" };
    if (challengeRow.sessionId !== params.sessionId) return { ok: false, reason: "invalid_request" };
    if (challengeRow.purpose !== DEVICE_CHALLENGE_PURPOSE) return { ok: false, reason: "invalid_request" };
    const now = new Date();
    if (challengeRow.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
    if (challengeRow.origin !== expectedOrigin) return { ok: false, reason: "invalid_request" };
    const storedHash = Buffer.from(challengeRow.challengeHash, "hex");
    const candidateHash = Buffer.from(expectedHash, "hex");
    if (storedHash.length !== candidateHash.length || !timingSafeEqual(storedHash, candidateHash)) {
      return { ok: false, reason: "invalid_request" };
    }

    const message = deviceChallengeMessage({
      challengeId: challengeRow.id,
      challenge: params.challenge,
      userId: params.userId,
      deviceId: device.id,
      sessionId: params.sessionId,
      purpose: DEVICE_CHALLENGE_PURPOSE,
      origin: challengeRow.origin,
    });
    let signatureValid = false;
    try {
      const publicKey = createPublicKey({ key: Buffer.from(device.publicKey, "base64url"), format: "der", type: "spki" });
      const signature = Buffer.from(params.signature, "base64url");
      signatureValid =
        signature.length === 64 &&
        verifySignature("sha256", Buffer.from(message, "utf8"), { key: publicKey, dsaEncoding: "ieee-p1363" }, signature);
    } catch {
      signatureValid = false;
    }
    if (!signatureValid) return { ok: false, reason: "invalid_signature" };

    const consumed = await tx
      .update(trustedDeviceChallenge)
      .set({ consumedAt: now })
      .where(and(eq(trustedDeviceChallenge.id, challengeRow.id), isNull(trustedDeviceChallenge.consumedAt)))
      .returning({ id: trustedDeviceChallenge.id });
    if (consumed.length === 0) return { ok: false, reason: "replayed" };
    await tx
      .update(trustedDevice)
      .set({ lastVerifiedAt: now, updatedAt: now })
      .where(eq(trustedDevice.id, device.id));
    await tx
      .insert(trustedDeviceSession)
      .values({ deviceId: device.id, sessionId: params.sessionId, userId: params.userId, lastVerifiedAt: now })
      .onConflictDoUpdate({
        target: [trustedDeviceSession.deviceId, trustedDeviceSession.sessionId],
        set: { lastVerifiedAt: now, userId: params.userId },
      });
    return {
      ok: true,
      unlock: {
        deviceId: device.id,
        vaultId: envelope.vaultId,
        envelope: mapEnvelope(envelope),
      },
    };
  });

  if (!result.ok) {
    if (result.reason !== "not_found") {
      const meta = getRequestMeta(params.headers);
      await recordAudit({
        userId: params.userId,
        actorId: params.userId,
        action: "device.verification_failed",
        entityType: "trusted_device",
        entityId: params.deviceId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason: result.reason, outcome: "denied", status: "failed" },
      });
    }
    switch (result.reason) {
      case "not_found":
        throw Errors.notFound("Устройство не найдено");
      case "revoked":
        throw Errors.forbidden("Автоматическая разблокировка отключена для этого устройства");
      case "envelope_missing":
        throw Errors.forbidden("Ключ устройства не зарегистрирован");
      case "expired":
        throw Errors.badRequest("Срок действия запроса истёк");
      case "replayed":
        throw Errors.badRequest("Запрос уже использован");
      case "invalid_signature":
        throw Errors.badRequest("Не удалось подтвердить устройство");
      default:
        throw Errors.badRequest("Запрос недействителен");
    }
  }

  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "device.auto_unlock_verified",
    entityType: "trusted_device",
    entityId: params.deviceId,
    metadata: { reason: "challenge_verified", status: "active" },
  });
  return result.unlock;
}

