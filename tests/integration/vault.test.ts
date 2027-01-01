import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { category, itemRevision, note, tag, vault, vaultItem, vaultKeyEnvelope } from "@/lib/db/schema";
import { dataAad } from "@/lib/crypto/constants";
import { decryptJson, encryptJson, generateRecoveryKey, generateVaultKey, wrapVaultKey, wrapVaultKeyWithRecovery } from "@/lib/crypto/vault";
import { createCategory, deleteCategory, updateCategory } from "@/lib/services/categories";
import { addFavorite, removeFavorite } from "@/lib/services/favorites";
import { createItem, getItemRevisions, purgeItem, restoreItem, trashItem, updateItem } from "@/lib/services/items";
import { createNote, createNotebook, deleteNotebook, emptyTrash, purgeNote, restoreNote, trashNote, updateNote } from "@/lib/services/notes";
import { deleteTagForUser } from "@/lib/services/tags";
import { getVaultEnvelopes, syncVault, updateMasterEnvelope, updateRecoveryEnvelope } from "@/lib/services/vault";
import { normalizeItemPayload } from "@/lib/items/registry";
import type { ActivatedUser } from "../helpers/db";
import { TEST_LOGIN_PASSWORD, createActiveAdmin, createActiveUser, loginAs, resetDatabase } from "../helpers/db";
import type { CategoryPayload, NotePayload, TagInputDTO, TagPayload, VaultItemPayload } from "@/lib/types";

let admin: ActivatedUser;
let alice: ActivatedUser;
let bob: ActivatedUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  bob = await createActiveUser(admin.userId, "bob");
});

async function newCategory(user: ActivatedUser, name: string, parentId: string | null = null) {
  const id = randomUUID();
  const payload = await encryptJson(
    { name, color: "#0f5c46", icon: "shield", description: "" },
    user.vaultKey,
    dataAad("category", user.userId, id),
  );
  return createCategory(user.userId, { id, parentId, payload });
}

async function newTag(user: ActivatedUser, name: string) {
  const id = randomUUID();
  const encrypted = await encryptJson({ name }, user.vaultKey, dataAad("tag", user.userId, id));
  return { id, name, encrypted, input: { id, ...encrypted } };
}

async function newItem(
  user: ActivatedUser,
  payload: VaultItemPayload,
  options?: { categoryId?: string | null; tags?: TagInputDTO[] },
) {
  const id = randomUUID();
  const encrypted = await encryptJson(payload, user.vaultKey, dataAad("item", user.userId, id));
  const item = await createItem(user.userId, {
    id,
    categoryId: options?.categoryId ?? null,
    payload: encrypted,
    tags: options?.tags ?? [],
  });
  return { id, payload, encrypted, item };
}

const sampleItem: VaultItemPayload = {
  schemaVersion: 2,
  type: "login",
  title: "GitHub Production",
  description: "Top secret note",
  typeSpecificData: {
    url: "https://github.com",
    username: "octocat@example.com",
    email: "octocat@example.com",
    password: "Ultra-Secret-Password-987!",
    phone: "+10000000000",
    totpSecret: "",
    recoveryCodes: "",
  },
  customFields: [{ id: "cf1", label: "Recovery codes", value: "AAAA-BBBB-CCCC", type: "secret", secret: true, order: 0 }],
};

describe("vault data encryption and isolation", () => {
  it("stores ciphertext only and returns per-user data", async () => {
    const social = await newCategory(alice, "Социальные сети");
    const tagRow = await newTag(alice, "work");
    const { id: itemId, encrypted } = await newItem(alice, sampleItem, {
      categoryId: social.id,
      tags: [tagRow.input],
    });

    const db = getDb();
    const rawItem = (await db.select().from(vaultItem).where(eq(vaultItem.id, itemId)))[0]!;
    const dump = JSON.stringify([
      rawItem,
      ...(await db.select().from(category).where(eq(category.userId, alice.userId))),
      ...(await db.select().from(tag).where(eq(tag.userId, alice.userId))),
    ]);
    expect(dump).not.toContain("GitHub Production");
    expect(dump).not.toContain("Ultra-Secret-Password-987!");
    expect(dump).not.toContain("octocat@example.com");
    expect(dump).not.toContain("Социальные сети");
    expect(dump).not.toContain("Recovery codes");
    expect(rawItem.ciphertext).toBe(encrypted.ciphertext);

    const decrypted = await decryptJson<VaultItemPayload>(
      rawItem,
      alice.vaultKey,
      dataAad("item", alice.userId, itemId),
    );
    expect(decrypted).toEqual(sampleItem);

    const aliceSync = await syncVault(alice.userId);
    expect(aliceSync.items).toHaveLength(1);
    expect(aliceSync.items[0]?.tagIds).toEqual([tagRow.id]);
    expect(aliceSync.categories).toHaveLength(1);
    expect(aliceSync.tags).toHaveLength(1);

    const bobSync = await syncVault(bob.userId);
    expect(bobSync.items).toHaveLength(0);
    expect(bobSync.categories).toHaveLength(0);
    expect(bobSync.tags).toHaveLength(0);
  });

  it("blocks IDOR/BOLA across users for items, categories, tags, notes and favorites", async () => {
    const aliceCategory = await newCategory(alice, "Alice category");
    const aliceTag = await newTag(alice, "alice-tag");
    const { id: aliceItemId } = await newItem(alice, sampleItem, {
      categoryId: aliceCategory.id,
      tags: [aliceTag.input],
    });

    const newPayload = await encryptJson(sampleItem, bob.vaultKey, dataAad("item", bob.userId, aliceItemId));
    await expect(updateItem(bob.userId, aliceItemId, { payload: newPayload })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(trashItem(bob.userId, aliceItemId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(restoreItem(bob.userId, aliceItemId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(purgeItem(bob.userId, aliceItemId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getItemRevisions(bob.userId, aliceItemId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateCategory(bob.userId, aliceCategory.id, { payload: (await encryptJson({ name: "stolen" }, bob.vaultKey, dataAad("category", bob.userId, aliceCategory.id))) }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteCategory(bob.userId, aliceCategory.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteTagForUser(bob.userId, aliceTag.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addFavorite(bob.userId, "item", aliceItemId)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Bob cannot reference Alice's category or tags.
    const bobItemId = randomUUID();
    const bobPayload = await encryptJson(sampleItem, bob.vaultKey, dataAad("item", bob.userId, bobItemId));
    await expect(
      createItem(bob.userId, { id: bobItemId, categoryId: aliceCategory.id, payload: bobPayload, tags: [] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      createItem(bob.userId, { id: bobItemId, categoryId: null, payload: bobPayload, tags: [aliceTag.input] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const ownBobItem = await newItem(bob, sampleItem);
    const updatePayload = await encryptJson({ ...sampleItem, title: "Bob" }, bob.vaultKey, dataAad("item", bob.userId, ownBobItem.id));
    await expect(
      updateItem(bob.userId, ownBobItem.id, { payload: updatePayload, categoryId: aliceCategory.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      updateItem(bob.userId, ownBobItem.id, { payload: updatePayload, tags: [aliceTag.input] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Alice's data is untouched.
    expect((await getItemRevisions(alice.userId, aliceItemId)).length).toBe(0);
    expect((await syncVault(alice.userId)).items).toHaveLength(1);
  });

  it("keeps revision history ciphertext-only and caps it", async () => {
    const { id, encrypted, payload } = await newItem(alice, sampleItem);
    let lastCipher = encrypted.ciphertext;
    for (let i = 0; i < 22; i += 1) {
      const updatedPayload = { ...payload, title: `Updated ${i}` };
      const next = await encryptJson(updatedPayload, alice.vaultKey, dataAad("item", alice.userId, id));
      await updateItem(alice.userId, id, { payload: next });
      lastCipher = next.ciphertext;
    }
    const revisions = await getItemRevisions(alice.userId, id);
    expect(revisions).toHaveLength(20);
    expect(revisions.some((rev) => rev.ciphertext === lastCipher)).toBe(false);
    expect(revisions[0]?.ciphertext).not.toBe(encrypted.ciphertext);
    const revisionText = JSON.stringify(revisions);
    expect(revisionText).not.toContain("GitHub Production");
    expect(revisionText).not.toContain("Updated");

    // Decrypting a revision works for the owner client.
    const oldestKept = revisions[revisions.length - 1]!;
    const decryptedRevision = await decryptJson<VaultItemPayload>(
      oldestKept,
      alice.vaultKey,
      dataAad("item", alice.userId, id),
    );
    expect(decryptedRevision.title).toMatch(/^Updated /);
    expect(await getDb().select().from(itemRevision).where(eq(itemRevision.itemId, id))).toHaveLength(20);
  });

  it("moves items and updates tags without creating content revisions", async () => {
    const categoryA = await newCategory(alice, "A");
    const categoryB = await newCategory(alice, "B");
    const tagA = await newTag(alice, "tagA");
    const { id } = await newItem(alice, sampleItem, { categoryId: categoryA.id, tags: [tagA.input] });

    const moved = await updateItem(alice.userId, id, { categoryId: categoryB.id });
    expect(moved.categoryId).toBe(categoryB.id);
    expect(moved.tagIds).toEqual([tagA.id]);
    expect(await getItemRevisions(alice.userId, id)).toHaveLength(0);

    const tagB = await newTag(alice, "tagB");
    const retagged = await updateItem(alice.userId, id, { tags: [tagB.input] });
    expect(retagged.tagIds).toEqual([tagB.id]);
    expect(await getItemRevisions(alice.userId, id)).toHaveLength(0);

    const untagged = await updateItem(alice.userId, id, { tags: [] });
    expect(untagged.tagIds).toEqual([]);
  });

  it("trash, restore and purge work with favorites", async () => {
    const { id } = await newItem(alice, sampleItem);
    const fav = await addFavorite(alice.userId, "item", id);
    expect(fav.targetType).toBe("item");
    await removeFavorite(alice.userId, "item", id);
    await addFavorite(alice.userId, "item", id);

    const trashed = await trashItem(alice.userId, id);
    expect(trashed.deletedAt).not.toBeNull();
    await expect(trashItem(bob.userId, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const nextPayload = await encryptJson(sampleItem, alice.vaultKey, dataAad("item", alice.userId, id));
    await expect(updateItem(alice.userId, id, { payload: nextPayload })).rejects.toMatchObject({ code: "CONFLICT" });

    const restored = await restoreItem(alice.userId, id);
    expect(restored.deletedAt).toBeNull();
    await trashItem(alice.userId, id);
    await purgeItem(alice.userId, id);
    const sync = await syncVault(alice.userId);
    expect(sync.items).toHaveLength(0);
    expect(sync.favorites).toHaveLength(0);
  });
});

describe("categories, notes and notebooks", () => {
  it("validates category parents and prevents cycles", async () => {
    const a = await newCategory(alice, "A");
    const b = await newCategory(alice, "B", a.id);
    await expect(
      updateCategory(alice.userId, a.id, {
        parentId: b.id,
        payload: await encryptJson({ name: "A" }, alice.vaultKey, dataAad("category", alice.userId, a.id)),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      updateCategory(alice.userId, a.id, {
        parentId: a.id,
        payload: await encryptJson({ name: "A" }, alice.vaultKey, dataAad("category", alice.userId, a.id)),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Deleting A re-parents B to A's parent (null) and unlinks items.
    const item = await newItem(alice, sampleItem, { categoryId: b.id });
    await deleteCategory(alice.userId, a.id);
    const sync = await syncVault(alice.userId);
    expect(sync.categories.find((row) => row.id === b.id)?.parentId).toBeNull();
    expect(sync.items.find((row) => row.id === item.id)?.categoryId).toBe(b.id);
  });

  it("stores encrypted notes, notebooks, tags and enforces isolation", async () => {
    const notebookId = randomUUID();
    const notebookPayload = await encryptJson(
      { name: "Infra notes", color: "#d98a2b", description: "" },
      alice.vaultKey,
      dataAad("notebook", alice.userId, notebookId),
    );
    const notebook = await createNotebook(alice.userId, { id: notebookId, payload: notebookPayload });
    expect(notebook.id).toBe(notebookId);

    const notePayloadData: NotePayload = {
      title: "Server runbook",
      content: "ssh root@10.0.0.1\npassword=NeverStoreMePlain",
      type: "code",
      language: "bash",
    };
    const noteId = randomUUID();
    const encrypted = await encryptJson(notePayloadData, alice.vaultKey, dataAad("note", alice.userId, noteId));
    const tagRow = await newTag(alice, "ops");
    const created = await createNote(alice.userId, {
      id: noteId,
      notebookId,
      payload: encrypted,
      tags: [tagRow.input],
    });
    expect(created.notebookId).toBe(notebookId);
    expect(created.tagIds).toEqual([tagRow.id]);

    const rawRows = await getDb().select().from(note).where(eq(note.id, noteId));
    expect(JSON.stringify(rawRows)).not.toContain("NeverStoreMePlain");
    expect(JSON.stringify(rawRows)).not.toContain("Server runbook");

    // Bob cannot modify or delete Alice's note/notebook.
    await expect(
      updateNote(bob.userId, noteId, {
        payload: await encryptJson(notePayloadData, bob.vaultKey, dataAad("note", bob.userId, noteId)),
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(trashNote(bob.userId, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(purgeNote(bob.userId, noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteNotebook(bob.userId, notebookId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addFavorite(bob.userId, "note", noteId)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Update payload and decrypt latest.
    const nextPayloadData = { ...notePayloadData, title: "Server runbook v2" };
    const next = await encryptJson(nextPayloadData, alice.vaultKey, dataAad("note", alice.userId, noteId));
    const updated = await updateNote(alice.userId, noteId, { payload: next });
    const decrypted = await decryptJson<NotePayload>(updated, alice.vaultKey, dataAad("note", alice.userId, noteId));
    expect(decrypted.title).toBe("Server runbook v2");

    // Deleting notebook unlinks notes instead of deleting them.
    await deleteNotebook(alice.userId, notebookId);
    const afterNotebookDelete = (await syncVault(alice.userId)).notes.find((row) => row.id === noteId);
    expect(afterNotebookDelete?.notebookId).toBeNull();

    // Tag deletion detaches from notes.
    await deleteTagForUser(alice.userId, tagRow.id);
    const afterTagDelete = (await syncVault(alice.userId)).notes.find((row) => row.id === noteId);
    expect(afterTagDelete?.tagIds).toEqual([]);

    // Trash, restore, empty trash.
    await addFavorite(alice.userId, "note", noteId);
    const trashed = await trashNote(alice.userId, noteId);
    expect(trashed.deletedAt).not.toBeNull();
    await restoreNote(alice.userId, noteId);
    await trashNote(alice.userId, noteId);
    const purged = await emptyTrash(alice.userId);
    expect(purged.notes).toBe(1);
    const sync = await syncVault(alice.userId);
    expect(sync.notes).toHaveLength(0);
    expect(sync.favorites).toHaveLength(0);
  });
});

describe("vault key envelopes", () => {
  it("returns only the owner's envelopes and rotates them on update", async () => {
    const before = await getVaultEnvelopes(alice.userId);
    expect(before.vaultId).toBe(alice.vaultId);
    expect(before.master.kdf).toBe("argon2id13");
    expect(before.recovery.kdf).toBe("hkdf-sha256");
    expect(before.policy.vaultAutoLockMinutes).toBe(15);

    const bobBefore = await getVaultEnvelopes(bob.userId);
    expect(bobBefore.vaultId).toBe(bob.vaultId);
    expect(bobBefore.vaultId).not.toBe(alice.vaultId);

    const newMaster = await wrapVaultKey(alice.vaultKey, "New-Master-Password-2026!", alice.vaultId);
    const newRecovery = await wrapVaultKeyWithRecovery(
      alice.vaultKey,
      await generateRecoveryKey(),
      alice.vaultId,
    );
    const aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
    await updateMasterEnvelope({
      userId: alice.userId,
      masterEnvelope: newMaster,
      loginPassword: TEST_LOGIN_PASSWORD,
      keyVerifier: alice.keyVerifier,
      headers: aliceHeaders,
    });
    await updateRecoveryEnvelope({
      userId: alice.userId,
      recoveryEnvelope: newRecovery,
      loginPassword: TEST_LOGIN_PASSWORD,
      keyVerifier: alice.keyVerifier,
      headers: aliceHeaders,
    });

    const after = await getVaultEnvelopes(alice.userId);
    expect(after.master.ciphertext).toBe(newMaster.ciphertext);
    expect(after.master.salt).toBe(newMaster.salt);
    expect(after.recovery.ciphertext).toBe(newRecovery.ciphertext);
    const vaultRow = (await getDb().select().from(vault).where(eq(vault.id, alice.vaultId)))[0];
    expect(vaultRow?.keyVersion).toBe(2);
    const envelopeRow = (await getDb().select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, alice.vaultId)))[0];
    expect(envelopeRow?.ciphertext).toBe(newMaster.ciphertext);

    // Bob's envelopes remain unchanged.
    const bobAfter = await getVaultEnvelopes(bob.userId);
    expect(bobAfter.master.ciphertext).toBe(bobBefore.master.ciphertext);
  });

  it("rejects a vault key rotation that was not encrypted to the old key? (sanity: fresh keys are independent)", async () => {
    const key1 = await generateVaultKey();
    const key2 = await generateVaultKey();
    expect(Buffer.from(key1).equals(Buffer.from(key2))).toBe(false);
  });

  it("keeps legacy flat encrypted items unchanged on sync and normalizes them on the client", async () => {
    const legacy = {
      type: "login",
      title: "Legacy login",
      url: "https://legacy.example",
      username: "legacy-user",
      password: "Legacy secret",
      email: "legacy@example.com",
      phone: "+10000000000",
      description: "Legacy notes",
      customFields: [{ id: "legacy-cf", label: "Legacy field", value: "0012", secret: true }],
    };
    const { id, encrypted } = await newItem(alice, legacy as unknown as VaultItemPayload);
    const sync = await syncVault(alice.userId);
    expect(sync.items[0]?.ciphertext).toBe(encrypted.ciphertext);
    expect(sync.items[0]?.nonce).toBe(encrypted.nonce);
    const raw = (await getDb().select().from(vaultItem).where(eq(vaultItem.id, id)))[0]!;
    expect(JSON.stringify(raw)).not.toContain("Legacy secret");
    expect(JSON.stringify(raw)).not.toContain("Legacy login");
    const decrypted = await decryptJson<unknown>(raw, alice.vaultKey, dataAad("item", alice.userId, id));
    const normalized = normalizeItemPayload(decrypted);
    expect(normalized.type).toBe("login");
    expect(normalized.title).toBe("Legacy login");
    expect(normalized.typeSpecificData.username).toBe("legacy-user");
    expect(normalized.typeSpecificData.password).toBe("Legacy secret");
    expect(normalized.customFields[0]).toMatchObject({ label: "Legacy field", value: "0012", type: "secret", secret: true, order: 0 });
  });
});
