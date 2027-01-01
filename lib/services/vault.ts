import { timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  category,
  favorite,
  note,
  noteTag,
  notebook,
  recoveryKeyMetadata,
  tag,
  vault,
  vaultItem,
  vaultItemTag,
  vaultKeyEnvelope,
  vaultRecoveryRequest,
} from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { recordSecurityEvent } from "@/lib/services/audit";
import { getPolicy } from "@/lib/services/policy";
import { verifySessionPassword } from "@/lib/services/users";
import type { DbTransaction } from "@/lib/services/tx";
import type {
  CategoryDTO,
  FavoriteDTO,
  MasterEnvelopeDTO,
  NoteDTO,
  NotebookDTO,
  RecoveryEnvelopeDTO,
  SyncDTO,
  TagDTO,
  VaultEnvelopesDTO,
} from "@/lib/types";

async function getVaultForUser(userId: string) {
  const rows = await getDb()
    .select({
      id: vault.id,
      keyVersion: vault.keyVersion,
      keyVerifier: vault.keyVerifier,
      master: vaultKeyEnvelope,
      recovery: recoveryKeyMetadata,
    })
    .from(vault)
    .innerJoin(vaultKeyEnvelope, eq(vaultKeyEnvelope.vaultId, vault.id))
    .innerJoin(recoveryKeyMetadata, eq(recoveryKeyMetadata.vaultId, vault.id))
    .where(eq(vault.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row) throw Errors.notFound("Хранилище не найдено");
  return row;
}

export async function getVaultEnvelopes(userId: string): Promise<VaultEnvelopesDTO> {
  const row = await getVaultForUser(userId);
  const policy = await getPolicy();
  const master = row.master;
  const recovery = row.recovery;
  return {
    vaultId: row.id,
    keyVersion: row.keyVersion,
    keyVerifierInitialized: Boolean(row.keyVerifier),
    master: {
      ciphertext: master.ciphertext,
      nonce: master.nonce,
      cryptoVersion: master.cryptoVersion,
      kdf: "argon2id13",
      kdfOpsLimit: master.kdfOpsLimit,
      kdfMemLimit: master.kdfMemLimit,
      kdfParallelism: master.kdfParallelism,
      salt: master.salt,
    },
    recovery: {
      ciphertext: recovery.ciphertext,
      nonce: recovery.nonce,
      cryptoVersion: recovery.cryptoVersion,
      kdf: "hkdf-sha256",
      salt: recovery.salt,
    },
    policy: { vaultAutoLockMinutes: policy.vaultAutoLockMinutes },
  };
}

export async function syncVault(userId: string): Promise<SyncDTO> {
  const db = getDb();
  const [items, categories, tags, notes, notebooks, favorites, itemTagRows, noteTagRows, policy] = await Promise.all([
    db.select().from(vaultItem).where(eq(vaultItem.userId, userId)).orderBy(desc(vaultItem.updatedAt)),
    db.select().from(category).where(eq(category.userId, userId)).orderBy(asc(category.createdAt)),
    db.select().from(tag).where(eq(tag.userId, userId)).orderBy(asc(tag.createdAt)),
    db.select().from(note).where(eq(note.userId, userId)).orderBy(desc(note.updatedAt)),
    db.select().from(notebook).where(eq(notebook.userId, userId)).orderBy(asc(notebook.createdAt)),
    db.select().from(favorite).where(eq(favorite.userId, userId)),
    db
      .select({ itemId: vaultItemTag.itemId, tagId: vaultItemTag.tagId })
      .from(vaultItemTag)
      .innerJoin(vaultItem, eq(vaultItem.id, vaultItemTag.itemId))
      .where(eq(vaultItem.userId, userId)),
    db
      .select({ noteId: noteTag.noteId, tagId: noteTag.tagId })
      .from(noteTag)
      .innerJoin(note, eq(note.id, noteTag.noteId))
      .where(eq(note.userId, userId)),
    getPolicy(),
  ]);

  const itemTags = new Map<string, string[]>();
  for (const row of itemTagRows) {
    const list = itemTags.get(row.itemId) ?? [];
    list.push(row.tagId);
    itemTags.set(row.itemId, list);
  }
  const noteTags = new Map<string, string[]>();
  for (const row of noteTagRows) {
    const list = noteTags.get(row.noteId) ?? [];
    list.push(row.tagId);
    noteTags.set(row.noteId, list);
  }

  return {
    items: items.map((row) => ({
      id: row.id,
      categoryId: row.categoryId,
      ciphertext: row.ciphertext,
      nonce: row.nonce,
      cryptoVersion: row.cryptoVersion,
      tagIds: itemTags.get(row.id) ?? [],
      deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    categories: categories.map(
      (row): CategoryDTO => ({
        id: row.id,
        parentId: row.parentId,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        cryptoVersion: row.cryptoVersion,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    ),
    tags: tags.map(
      (row): TagDTO => ({
        id: row.id,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        cryptoVersion: row.cryptoVersion,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    notes: notes.map(
      (row): NoteDTO => ({
        id: row.id,
        notebookId: row.notebookId,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        cryptoVersion: row.cryptoVersion,
        tagIds: noteTags.get(row.id) ?? [],
        deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    ),
    notebooks: notebooks.map(
      (row): NotebookDTO => ({
        id: row.id,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        cryptoVersion: row.cryptoVersion,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    ),
    favorites: favorites.map(
      (row): FavoriteDTO => ({
        targetType: row.targetType,
        targetId: row.targetId,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    policy: {
      vaultAutoLockMinutes: policy.vaultAutoLockMinutes,
      loginMaxAttempts: policy.loginMaxAttempts,
      loginWindowMinutes: policy.loginWindowMinutes,
      loginLockMinutes: policy.loginLockMinutes,
    },
  };
}

async function cancelActiveRecoveryRequests(
  tx: DbTransaction,
  userId: string,
  now: Date,
): Promise<string[]> {
  const cancelled = await tx
    .update(vaultRecoveryRequest)
    .set({ status: "cancelled", cancelledAt: now, updatedAt: now })
    .where(
      and(
        eq(vaultRecoveryRequest.userId, userId),
        inArray(vaultRecoveryRequest.status, ["pending", "confirmed"]),
        gt(vaultRecoveryRequest.expiresAt, now),
      ),
    )
    .returning({ id: vaultRecoveryRequest.id });
  return cancelled.map((entry) => entry.id);
}

type EnvelopeChangeAuth = {
  userId: string;
  loginPassword: string;
  keyVerifier: string;
  headers: Headers;
};

async function assertEnvelopeChangeAuth(params: EnvelopeChangeAuth): Promise<void> {
  const rate = await consumeRateLimit(`vault:reauth:${params.userId}`, 5, 300);
  if (rate.unavailable) throw Errors.serviceUnavailable("Сервис подтверждения недоступен");
  if (!rate.allowed) throw Errors.rateLimited(rate.retryAfter || 300);
  const ok = await verifySessionPassword(params.loginPassword, params.headers);
  if (!ok) {
    const meta = getRequestMeta(params.headers);
    await recordSecurityEvent({
      userId: params.userId,
      type: "vault.reauth_failed",
      severity: "warning",
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { scope: "vault-envelope" },
    });
    throw Errors.reauthRequired();
  }
}

/**
 * Initializes key confirmation for legacy vaults that predate key_verifier.
 * The client calls this only after successfully decrypting the vault locally, so it runs
 * independently of the first password change. Initialization is atomic and never overwrites
 * an existing verifier. Returns initialized=false when the same verifier is already stored.
 */
export async function initializeVaultKeyVerifier(params: {
  userId: string;
  keyVerifier: string;
}): Promise<{ initialized: boolean }> {
  const providedBytes = Buffer.from(params.keyVerifier, "base64");
  if (providedBytes.length !== 32) throw Errors.badRequest("Некорректное подтверждение ключа хранилища");
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const updated = await tx
      .update(vault)
      .set({ keyVerifier: params.keyVerifier, updatedAt: now })
      .where(and(eq(vault.userId, params.userId), isNull(vault.keyVerifier)))
      .returning({ id: vault.id });
    if (updated.length === 1) return { initialized: true };

    const rows = await tx
      .select({ keyVerifier: vault.keyVerifier })
      .from(vault)
      .where(eq(vault.userId, params.userId))
      .limit(1);
    const row = rows[0];
    if (!row) throw Errors.notFound("Хранилище не найдено");
    if (!row.keyVerifier) throw Errors.conflict("Не удалось инициализировать подтверждение ключа");
    const storedBytes = Buffer.from(row.keyVerifier, "base64");
    if (storedBytes.length === providedBytes.length && timingSafeEqual(storedBytes, providedBytes)) {
      return { initialized: false };
    }
    throw Errors.conflict("Подтверждение ключа хранилища уже инициализировано");
  });
}

async function assertCurrentVaultKey(
  row: { id: string; keyVerifier: string | null },
  provided: string,
): Promise<void> {
  const providedBytes = Buffer.from(provided, "base64");
  if (providedBytes.length !== 32) throw Errors.forbidden("Не удалось подтвердить текущий ключ хранилища");
  if (!row.keyVerifier) {
    // Legacy vaults must initialize confirmation explicitly via initializeVaultKeyVerifier
    // after local unlock; an envelope change must never bind an arbitrary verifier.
    throw Errors.forbidden("Подтверждение ключа хранилища не инициализировано");
  }
  const storedBytes = Buffer.from(row.keyVerifier, "base64");
  if (storedBytes.length !== providedBytes.length || !timingSafeEqual(storedBytes, providedBytes)) {
    throw Errors.forbidden("Не удалось подтвердить текущий ключ хранилища");
  }
}

export async function updateMasterEnvelope(
  params: EnvelopeChangeAuth & { masterEnvelope: MasterEnvelopeDTO },
): Promise<{ cancelledRecoveryRequests: string[]; keyVersion: number }> {
  const { userId, masterEnvelope } = params;
  const row = await getVaultForUser(userId);
  await assertEnvelopeChangeAuth(params);
  return getDb().transaction(async (tx) => {
    const now = new Date();
    await assertCurrentVaultKey(row, params.keyVerifier);
    await tx
      .update(vaultKeyEnvelope)
      .set({
        kdf: masterEnvelope.kdf,
        kdfOpsLimit: masterEnvelope.kdfOpsLimit,
        kdfMemLimit: masterEnvelope.kdfMemLimit,
        kdfParallelism: masterEnvelope.kdfParallelism,
        salt: masterEnvelope.salt,
        nonce: masterEnvelope.nonce,
        ciphertext: masterEnvelope.ciphertext,
        cryptoVersion: masterEnvelope.cryptoVersion,
        updatedAt: now,
      })
      .where(eq(vaultKeyEnvelope.vaultId, row.id));
    const bumped = await tx
      .update(vault)
      .set({ keyVersion: sql`${vault.keyVersion} + 1`, updatedAt: now })
      .where(eq(vault.id, row.id))
      .returning({ keyVersion: vault.keyVersion });
    const cancelled = await cancelActiveRecoveryRequests(tx, userId, now);
    return {
      cancelledRecoveryRequests: cancelled,
      keyVersion: bumped[0]?.keyVersion ?? row.keyVersion + 1,
    };
  });
}

export async function updateRecoveryEnvelope(
  params: EnvelopeChangeAuth & { recoveryEnvelope: RecoveryEnvelopeDTO },
): Promise<{ cancelledRecoveryRequests: string[] }> {
  const { userId, recoveryEnvelope } = params;
  const row = await getVaultForUser(userId);
  await assertEnvelopeChangeAuth(params);
  return getDb().transaction(async (tx) => {
    const now = new Date();
    await assertCurrentVaultKey(row, params.keyVerifier);
    await tx
      .update(recoveryKeyMetadata)
      .set({
        kdf: recoveryEnvelope.kdf,
        salt: recoveryEnvelope.salt,
        nonce: recoveryEnvelope.nonce,
        ciphertext: recoveryEnvelope.ciphertext,
        cryptoVersion: recoveryEnvelope.cryptoVersion,
        updatedAt: now,
      })
      .where(eq(recoveryKeyMetadata.vaultId, row.id));
    const cancelled = await cancelActiveRecoveryRequests(tx, userId, now);
    return { cancelledRecoveryRequests: cancelled };
  });
}

export type { MasterEnvelopeDTO, RecoveryEnvelopeDTO };
