import { dataAad, type EncryptedPayloadKind } from "@/lib/crypto/constants";
import { decryptJson, encryptJson, unwrapVaultKey, zeroize, type MasterEnvelope } from "@/lib/crypto/vault";

export type BackupRow = Record<string, unknown>;

export type UserBackupTables = Record<string, BackupRow[]>;

export type UserBackupPayload = {
  format: "aegis-vault-user-backup";
  version: 1;
  ownerId: string;
  createdAt: string;
  appVersion?: string;
  tables: UserBackupTables;
};

export type FullBackupPayload = {
  format: "aegis-vault-backup";
  version: 1;
  tables: UserBackupTables;
};

export type MasterEnvelopeInput = {
  ciphertext: string;
  nonce: string;
  cryptoVersion: string;
  kdf: string;
  kdfOpsLimit: number;
  kdfMemLimit: number;
  kdfParallelism: number;
  salt: string;
};

export type MigrateUserBackupInput = {
  userBackup: UserBackupPayload;
  oldFullBackup?: FullBackupPayload | null;
  oldMasterPassword: string;
  currentUserId: string;
  currentVaultId: string;
  currentMasterEnvelope: MasterEnvelopeInput;
  currentMasterPassword: string;
};

const ID_TABLES = ["category", "tag", "notebook", "vault_item", "note", "item_revision", "favorite"] as const;
const ENCRYPTED_TABLES: Array<{ table: string; kind: EncryptedPayloadKind }> = [
  { table: "category", kind: "category" },
  { table: "tag", kind: "tag" },
  { table: "notebook", kind: "notebook" },
  { table: "vault_item", kind: "item" },
  { table: "note", kind: "note" },
];
const INSERT_ORDER = [
  "category",
  "tag",
  "notebook",
  "vault_item",
  "note",
  "item_revision",
  "favorite",
  "note_tag",
  "vault_item_tag",
] as const;

function backupRows(tables: UserBackupTables, name: string): BackupRow[] {
  const rows = tables[name];
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object" && !Array.isArray(row)) : [];
}

function textField(row: BackupRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || !value) throw new Error("Копия повреждена: не хватает обязательного поля");
  return value;
}

function toMasterEnvelope(input: MasterEnvelopeInput): MasterEnvelope {
  if (input.kdf !== "argon2id13") throw new Error("Копия создана несовместимой версией приложения");
  return {
    ciphertext: input.ciphertext,
    nonce: input.nonce,
    cryptoVersion: input.cryptoVersion as MasterEnvelope["cryptoVersion"],
    kdf: "argon2id13",
    kdfOpsLimit: Number(input.kdfOpsLimit),
    kdfMemLimit: Number(input.kdfMemLimit),
    kdfParallelism: Number(input.kdfParallelism),
    salt: input.salt,
  };
}

/** Finds the old vault key envelope for the backup owner inside a full database backup. */
export function findOldVaultKeyEnvelope(
  fullBackup: FullBackupPayload,
  ownerId: string,
): { vaultId: string; envelope: MasterEnvelopeInput } {
  const vault = backupRows(fullBackup.tables, "vault").find((row) => row.user_id === ownerId);
  if (!vault || typeof vault.id !== "string") {
    throw new Error("В полной копии старой базы нет хранилища для владельца этой копии");
  }
  const raw = backupRows(fullBackup.tables, "vault_key_envelope").find((row) => row.vault_id === vault.id);
  if (!raw) throw new Error("В полной копии старой базы нет ключа шифрования хранилища");
  return {
    vaultId: vault.id,
    envelope: {
      ciphertext: textField(raw, "ciphertext"),
      nonce: textField(raw, "nonce"),
      cryptoVersion: textField(raw, "crypto_version"),
      kdf: textField(raw, "kdf"),
      kdfOpsLimit: Number(raw.kdf_ops_limit),
      kdfMemLimit: Number(raw.kdf_mem_limit),
      kdfParallelism: Number(raw.kdf_parallelism),
      salt: textField(raw, "salt"),
    },
  };
}

/**
 * Re-encrypts a user backup made in another account/database for the current account.
 * The old vault key is unwrapped in the browser with the old master password; the current
 * vault key is unwrapped with the current master password. No password or key leaves the browser.
 */
export async function migrateUserBackup(input: MigrateUserBackupInput): Promise<UserBackupPayload> {
  const oldOwnerId = input.userBackup.ownerId;
  if (oldOwnerId === input.currentUserId) {
    // Same account and database: no re-encryption is needed.
    return input.userBackup;
  }
  if (!input.oldFullBackup) throw new Error("Нужна полная копия старой базы (aegis-vault-backup-*.json)");
  const { vaultId: oldVaultId, envelope: oldEnvelope } = findOldVaultKeyEnvelope(input.oldFullBackup, oldOwnerId);

  let oldKey: Uint8Array | null = null;
  let newKey: Uint8Array | null = null;
  try {
    try {
      oldKey = await unwrapVaultKey(toMasterEnvelope(oldEnvelope), input.oldMasterPassword, oldVaultId);
    } catch {
      throw new Error("Неверный пароль старого хранилища или повреждена полная копия старой базы");
    }
    try {
      newKey = await unwrapVaultKey(
        toMasterEnvelope(input.currentMasterEnvelope),
        input.currentMasterPassword,
        input.currentVaultId,
      );
    } catch {
      throw new Error("Неверный мастер-пароль текущего аккаунта");
    }

    for (const rows of Object.values(input.userBackup.tables)) {
      if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
        throw new Error("Копия повреждена: неверный формат таблиц");
      }
    }
    const tables: UserBackupTables = {};
    for (const name of INSERT_ORDER) {
      tables[name] = backupRows(input.userBackup.tables, name).map((row) => ({ ...row }));
    }

    const idMap = new Map<string, string>();
    for (const name of ID_TABLES) {
      for (const row of tables[name] ?? []) {
        const id = typeof row.id === "string" ? row.id : "";
        if (id) idMap.set(id, crypto.randomUUID());
      }
    }
    const remap = (value: unknown): unknown => {
      if (typeof value === "string" && idMap.has(value)) return idMap.get(value)!;
      return value;
    };

    for (const { table, kind } of ENCRYPTED_TABLES) {
      for (const row of tables[table] ?? []) {
        const oldId = typeof row.id === "string" ? row.id : "";
        if (!oldId) throw new Error("Копия повреждена: у записи нет идентификатора");
        let payload: unknown;
        try {
          payload = await decryptJson(
            {
              ciphertext: textField(row, "ciphertext"),
              nonce: textField(row, "nonce"),
              cryptoVersion: textField(row, "crypto_version") as "v1",
            },
            oldKey,
            dataAad(kind, oldOwnerId, oldId),
          );
        } catch {
          throw new Error("Не удалось расшифровать данные старой копии. Проверьте пароль старого хранилища и целостность файла.");
        }
        const newId = idMap.get(oldId);
        if (!newId) throw new Error("Копия повреждена: не удалось сопоставить идентификаторы");
        const blob = await encryptJson(payload, newKey, dataAad(kind, input.currentUserId, newId));
        row.id = newId;
        row.user_id = input.currentUserId;
        row.ciphertext = blob.ciphertext;
        row.nonce = blob.nonce;
        row.crypto_version = blob.cryptoVersion;
      }
    }

    for (const row of tables.item_revision ?? []) {
      const oldRevisionId = typeof row.id === "string" ? row.id : "";
      const oldItemId = typeof row.item_id === "string" ? row.item_id : "";
      if (!oldRevisionId || !oldItemId) throw new Error("Копия повреждена: у истории записи нет ссылки на запись");
      let payload: unknown;
      try {
        payload = await decryptJson(
          {
            ciphertext: textField(row, "ciphertext"),
            nonce: textField(row, "nonce"),
            cryptoVersion: textField(row, "crypto_version") as "v1",
          },
          oldKey,
          dataAad("item", oldOwnerId, oldItemId),
        );
      } catch {
        throw new Error("Не удалось расшифровать историю записей старой копии");
      }
      const newItemId = idMap.get(oldItemId);
      if (!newItemId) throw new Error("Копия повреждена: история ссылается на неизвестную запись");
      const blob = await encryptJson(payload, newKey, dataAad("item", input.currentUserId, newItemId));
      row.id = idMap.get(oldRevisionId) ?? crypto.randomUUID();
      row.item_id = newItemId;
      row.user_id = input.currentUserId;
      row.ciphertext = blob.ciphertext;
      row.nonce = blob.nonce;
      row.crypto_version = blob.cryptoVersion;
    }

    for (const row of tables.category ?? []) {
      row.parent_id = remap(row.parent_id);
      row.user_id = input.currentUserId;
    }
    for (const row of tables.tag ?? []) row.user_id = input.currentUserId;
    for (const row of tables.notebook ?? []) row.user_id = input.currentUserId;
    for (const row of tables.vault_item ?? []) {
      row.category_id = remap(row.category_id);
      row.user_id = input.currentUserId;
    }
    for (const row of tables.note ?? []) {
      row.notebook_id = remap(row.notebook_id);
      row.user_id = input.currentUserId;
    }
    for (const row of tables.favorite ?? []) {
      row.id = remap(row.id);
      row.user_id = input.currentUserId;
      row.target_id = remap(row.target_id);
    }
    for (const row of tables.note_tag ?? []) {
      row.note_id = remap(row.note_id);
      row.tag_id = remap(row.tag_id);
    }
    for (const row of tables.vault_item_tag ?? []) {
      row.item_id = remap(row.item_id);
      row.tag_id = remap(row.tag_id);
    }

    return {
      format: "aegis-vault-user-backup",
      version: 1,
      ownerId: input.currentUserId,
      createdAt: new Date().toISOString(),
      tables,
    };
  } finally {
    await zeroize(oldKey, newKey);
  }
}

