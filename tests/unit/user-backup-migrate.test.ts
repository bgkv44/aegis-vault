import { describe, expect, it } from "vitest";
import { dataAad } from "@/lib/crypto/constants";
import { decryptJson, encryptJson, generateVaultKey, wrapVaultKey } from "@/lib/crypto/vault";
import {
  findOldVaultKeyEnvelope,
  migrateUserBackup,
  type FullBackupPayload,
  type UserBackupPayload,
} from "@/lib/crypto/user-backup-migrate";

const OLD_USER = "3c6043cd-c757-4264-9589-1d6761a02eef";
const OLD_VAULT = "8cfd5ff8-ac7b-4431-8862-77a303b5c55a";
const NEW_USER = "9a111111-1111-4111-8111-111111111111";
const NEW_VAULT = "9b222222-2222-4222-8222-222222222222";
const OLD_MASTER = "Old-Master-Password-2026!";
const NEW_MASTER = "New-Master-Password-2026!";

async function buildOldData() {
  const oldKey = await generateVaultKey();
  const oldEnvelope = await wrapVaultKey(oldKey, OLD_MASTER, OLD_VAULT);

  const categoryId = "c0000000-0000-4000-8000-000000000001";
  const tagId = "t0000000-0000-4000-8000-000000000001";
  const itemId = "i0000000-0000-4000-8000-000000000001";
  const noteId = "n0000000-0000-4000-8000-000000000001";
  const revisionId = "r0000000-0000-4000-8000-000000000001";
  const favoriteId = "f0000000-0000-4000-8000-000000000001";
  const now = "2026-12-31T10:00:00.000Z";

  const categoryPayload = { name: "Банк", color: "#0f5c46", icon: "key", description: "" };
  const itemPayload = {
    type: "login",
    title: "Old bank",
    url: "https://bank.example",
    username: "old-login",
    password: "OLD-SECRET-PASSWORD-2026",
    email: "",
    phone: "",
    description: "",
    customFields: [],
  };
  const notePayload = { title: "Old note", content: "old-note-text", type: "private", language: "plaintext" };

  const categoryBlob = await encryptJson(categoryPayload, oldKey, dataAad("category", OLD_USER, categoryId));
  const tagBlob = await encryptJson({ name: "старый-тег" }, oldKey, dataAad("tag", OLD_USER, tagId));
  const itemBlob = await encryptJson(itemPayload, oldKey, dataAad("item", OLD_USER, itemId));
  const revisionBlob = await encryptJson({ ...itemPayload, password: "PREVIOUS-OLD-PASSWORD" }, oldKey, dataAad("item", OLD_USER, itemId));
  const noteBlob = await encryptJson(notePayload, oldKey, dataAad("note", OLD_USER, noteId));

  const userBackup: UserBackupPayload = {
    format: "aegis-vault-user-backup",
    version: 1,
    ownerId: OLD_USER,
    createdAt: "2027-01-01T09:42:52.164Z",
    tables: {
      category: [{ id: categoryId, user_id: OLD_USER, parent_id: null, ...categoryBlob, crypto_version: "v1", created_at: now, updated_at: now }],
      tag: [{ id: tagId, user_id: OLD_USER, ...tagBlob, crypto_version: "v1", created_at: now }],
      notebook: [],
      vault_item: [
        {
          id: itemId,
          user_id: OLD_USER,
          category_id: categoryId,
          ...itemBlob,
          crypto_version: "v1",
          deleted_at: null,
          created_at: now,
          updated_at: now,
        },
      ],
      note: [
        {
          id: noteId,
          user_id: OLD_USER,
          notebook_id: null,
          ...noteBlob,
          crypto_version: "v1",
          deleted_at: null,
          created_at: now,
          updated_at: now,
        },
      ],
      item_revision: [
        { id: revisionId, item_id: itemId, user_id: OLD_USER, ...revisionBlob, crypto_version: "v1", created_at: now },
      ],
      favorite: [{ id: favoriteId, user_id: OLD_USER, target_type: "item", target_id: itemId, created_at: now }],
      note_tag: [],
      vault_item_tag: [{ item_id: itemId, tag_id: tagId }],
    },
  };

  const fullBackup: FullBackupPayload = {
    format: "aegis-vault-backup",
    version: 1,
    tables: {
      vault: [{ id: OLD_VAULT, user_id: OLD_USER, key_version: 1, created_at: now, updated_at: now }],
      vault_key_envelope: [
        {
          id: "e0000000-0000-4000-8000-000000000001",
          vault_id: OLD_VAULT,
          kdf: oldEnvelope.kdf,
          kdf_ops_limit: oldEnvelope.kdfOpsLimit,
          kdf_mem_limit: oldEnvelope.kdfMemLimit,
          kdf_parallelism: oldEnvelope.kdfParallelism,
          salt: oldEnvelope.salt,
          nonce: oldEnvelope.nonce,
          ciphertext: oldEnvelope.ciphertext,
          crypto_version: oldEnvelope.cryptoVersion,
          created_at: now,
          updated_at: now,
        },
      ],
    },
  };

  return { userBackup, fullBackup, itemPayload, categoryPayload, notePayload };
}

describe("user backup migration between accounts", () => {
  it("re-encrypts data from another account and database into the current account", async () => {
    const { userBackup, fullBackup, itemPayload, categoryPayload, notePayload } = await buildOldData();
    const newKey = await generateVaultKey();
    const newEnvelope = await wrapVaultKey(newKey, NEW_MASTER, NEW_VAULT);

    const oldEnvelope = findOldVaultKeyEnvelope(fullBackup, OLD_USER);
    expect(oldEnvelope.vaultId).toBe(OLD_VAULT);

    const migrated = await migrateUserBackup({
      userBackup,
      oldFullBackup: fullBackup,
      oldMasterPassword: OLD_MASTER,
      currentUserId: NEW_USER,
      currentVaultId: NEW_VAULT,
      currentMasterEnvelope: newEnvelope,
      currentMasterPassword: NEW_MASTER,
    });

    expect(migrated.ownerId).toBe(NEW_USER);
    expect(migrated.format).toBe("aegis-vault-user-backup");

    const category = migrated.tables.category![0]!;
    const tag = migrated.tables.tag![0]!;
    const item = migrated.tables.vault_item![0]!;
    const note = migrated.tables.note![0]!;
    const revision = migrated.tables.item_revision![0]!;
    const favorite = migrated.tables.favorite![0]!;
    for (const row of [category, tag, item, note, revision, favorite]) {
      expect(row.user_id).toBe(NEW_USER);
    }
    // Row ids change because the old AAD was bound to the old user id and row id.
    expect(category.id).not.toBe(userBackup.tables.category![0]!.id);
    expect(item.id).not.toBe(userBackup.tables.vault_item![0]!.id);
    expect(item.category_id).toBe(category.id);
    expect(revision.item_id).toBe(item.id);
    expect(favorite.target_id).toBe(item.id);
    expect(migrated.tables.vault_item_tag).toEqual([{ item_id: item.id, tag_id: tag.id }]);

    const newCategory = await decryptJson<typeof categoryPayload>(
      { ciphertext: String(category.ciphertext), nonce: String(category.nonce), cryptoVersion: "v1" },
      newKey,
      dataAad("category", NEW_USER, String(category.id)),
    );
    expect(newCategory).toEqual(categoryPayload);

    const newItem = await decryptJson<typeof itemPayload>(
      { ciphertext: String(item.ciphertext), nonce: String(item.nonce), cryptoVersion: "v1" },
      newKey,
      dataAad("item", NEW_USER, String(item.id)),
    );
    expect(newItem).toEqual(itemPayload);

    const newRevision = await decryptJson<{ password: string }>(
      { ciphertext: String(revision.ciphertext), nonce: String(revision.nonce), cryptoVersion: "v1" },
      newKey,
      dataAad("item", NEW_USER, String(item.id)),
    );
    expect(newRevision.password).toBe("PREVIOUS-OLD-PASSWORD");

    const newNote = await decryptJson<typeof notePayload>(
      { ciphertext: String(note.ciphertext), nonce: String(note.nonce), cryptoVersion: "v1" },
      newKey,
      dataAad("note", NEW_USER, String(note.id)),
    );
    expect(newNote).toEqual(notePayload);
  });

  it("rejects a damaged backup instead of silently dropping data", async () => {
    const { userBackup, fullBackup } = await buildOldData();
    const newEnvelope = await wrapVaultKey(await generateVaultKey(), NEW_MASTER, NEW_VAULT);
    const damaged = { ...userBackup, tables: { ...userBackup.tables, vault_item: "not-an-array" } } as unknown as UserBackupPayload;
    await expect(
      migrateUserBackup({
        userBackup: damaged,
        oldFullBackup: fullBackup,
        oldMasterPassword: OLD_MASTER,
        currentUserId: NEW_USER,
        currentVaultId: NEW_VAULT,
        currentMasterEnvelope: newEnvelope,
        currentMasterPassword: NEW_MASTER,
      }),
    ).rejects.toThrow("Копия повреждена");
  });

  it("rejects a wrong old master password or a wrong current master password", async () => {
    const { userBackup, fullBackup } = await buildOldData();
    const newKey = await generateVaultKey();
    const newEnvelope = await wrapVaultKey(newKey, NEW_MASTER, NEW_VAULT);

    await expect(
      migrateUserBackup({
        userBackup,
        oldFullBackup: fullBackup,
        oldMasterPassword: "Wrong-Old-Password-2026!",
        currentUserId: NEW_USER,
        currentVaultId: NEW_VAULT,
        currentMasterEnvelope: newEnvelope,
        currentMasterPassword: NEW_MASTER,
      }),
    ).rejects.toThrow("Неверный пароль старого хранилища");

    await expect(
      migrateUserBackup({
        userBackup,
        oldFullBackup: fullBackup,
        oldMasterPassword: OLD_MASTER,
        currentUserId: NEW_USER,
        currentVaultId: NEW_VAULT,
        currentMasterEnvelope: newEnvelope,
        currentMasterPassword: "Wrong-New-Password-2026!",
      }),
    ).rejects.toThrow("Неверный мастер-пароль текущего аккаунта");
  });
});
