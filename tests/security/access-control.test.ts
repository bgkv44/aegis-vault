import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getRedis } from "@/lib/redis";
import { recoveryKeyMetadata, user as userTable, vault, vaultKeyEnvelope } from "@/lib/db/schema";
import { dataAad } from "@/lib/crypto/constants";
import { computeVaultKeyVerifier, decryptJson, encryptJson, generateRecoveryKey, generateVaultKey, wrapVaultKey, wrapVaultKeyWithRecovery } from "@/lib/crypto/vault";
import { createCategory } from "@/lib/services/categories";
import { createItem } from "@/lib/services/items";
import { createNotebook, createNote } from "@/lib/services/notes";
import {
  TEST_LOGIN_PASSWORD,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  type ActivatedUser,
} from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

import { POST as createItemRoute } from "@/app/api/items/route";
import { POST as createCategoryRoute } from "@/app/api/categories/route";
import { DELETE as deleteItemRoute, PATCH as patchItemRoute } from "@/app/api/items/[id]/route";
import { GET as itemRevisionsRoute } from "@/app/api/items/[id]/revisions/route";
import { POST as restoreItemRoute } from "@/app/api/items/[id]/restore/route";
import { DELETE as purgeItemRoute } from "@/app/api/items/[id]/purge/route";
import { DELETE as deleteCategoryRoute, PATCH as patchCategoryRoute } from "@/app/api/categories/[id]/route";
import { DELETE as deleteNoteRoute, PATCH as patchNoteRoute } from "@/app/api/notes/[id]/route";
import { POST as restoreNoteRoute } from "@/app/api/notes/[id]/restore/route";
import { DELETE as purgeNoteRoute } from "@/app/api/notes/[id]/purge/route";
import { DELETE as deleteNotebookRoute, PATCH as patchNotebookRoute } from "@/app/api/notebooks/[id]/route";
import { DELETE as deleteTagRoute } from "@/app/api/tags/[id]/route";
import { DELETE as removeFavoriteRoute, POST as addFavoriteRoute } from "@/app/api/favorites/route";
import { GET as syncRoute } from "@/app/api/vault/sync/route";
import { GET as envelopesRoute } from "@/app/api/vault/envelopes/route";
import { PUT as masterEnvelopeRoute } from "@/app/api/vault/master-envelope/route";
import { POST as masterChangeRoute } from "@/app/api/vault/master-password/change/route";
import { PUT as recoveryEnvelopeRoute } from "@/app/api/vault/recovery-envelope/route";
import { POST as keyVerifierRoute } from "@/app/api/vault/key-verifier/route";
import { DELETE as emptyTrashRoute } from "@/app/api/trash/route";
import { DELETE as otherSessionsRoute, GET as accountSessionsRoute } from "@/app/api/account/sessions/route";
import { DELETE as accountSessionRoute } from "@/app/api/account/sessions/[id]/route";
import { DELETE as passkeyRoute } from "@/app/api/account/passkeys/[id]/route";
import { GET as adminDashboardRoute } from "@/app/api/admin/dashboard/route";
import { GET as adminUsersRoute, POST as adminCreateUserRoute } from "@/app/api/admin/users/route";
import { POST as adminBlockRoute } from "@/app/api/admin/users/[id]/block/route";
import { POST as adminAccessLinkRoute } from "@/app/api/admin/users/[id]/access-link/route";
import { POST as adminRevokeSessionsRoute } from "@/app/api/admin/users/[id]/revoke-sessions/route";
import { GET as adminUserVaultEnvelopesRoute } from "@/app/api/admin/users/[id]/vault-envelopes/route";
import { POST as adminUserBackupRestoreRoute } from "@/app/api/admin/users/[id]/backup/restore/route";
import { DELETE as adminDeleteUserRoute } from "@/app/api/admin/users/[id]/route";
import { GET as adminAuditRoute } from "@/app/api/admin/audit/route";
import { GET as adminPolicyRoute, PUT as adminPolicyPutRoute } from "@/app/api/admin/policy/route";
import { GET as adminSystemRoute } from "@/app/api/admin/system/route";
import { GET as adminSessionsRoute } from "@/app/api/admin/sessions/route";
import { DELETE as adminSessionRoute } from "@/app/api/admin/sessions/[id]/route";
import { GET as adminBackupRoute } from "@/app/api/admin/backup/route";
import { POST as adminBackupRestoreRoute } from "@/app/api/admin/backup/restore/route";
import { GET as userBackupsRoute, POST as userBackupCreateRoute } from "@/app/api/vault/backups/route";
import { GET as userBackupDownloadRoute } from "@/app/api/vault/backups/[name]/route";
import { POST as userBackupRestoreStoredRoute } from "@/app/api/vault/backups/[name]/restore/route";
import { POST as userBackupRestoreUploadRoute } from "@/app/api/vault/backups/restore/route";
import { POST as authPOST } from "@/app/api/auth/[...all]/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const nameCtx = (name: string) => ({ params: Promise.resolve({ name }) });
async function clearAdminReauth(): Promise<void> {
  await getRedis().del(`aegis:rl:admin:reauth:${admin.userId}`);
}

let admin: ActivatedUser;
let alice: ActivatedUser;
let bob: ActivatedUser;
let adminHeaders: Headers;
let aliceHeaders: Headers;
let bobHeaders: Headers;

type Fixture = {
  categoryId: string;
  itemId: string;
  noteId: string;
  notebookId: string;
  tagId: string;
  itemPayload: Record<string, unknown>;
  notePayload: Record<string, unknown>;
};

let fixture: Fixture;

async function createFixture(): Promise<Fixture> {
  const categoryId = randomUUID();
  await createCategory(alice.userId, {
    id: categoryId,
    parentId: null,
    payload: await encryptJson({ name: "Alice private category", color: "#0f5c46", icon: "key", description: "" }, alice.vaultKey, dataAad("category", alice.userId, categoryId)),
  });

  const tagId = randomUUID();
  const tagBlob = await encryptJson({ name: "alice-secret-tag" }, alice.vaultKey, dataAad("tag", alice.userId, tagId));
  const itemId = randomUUID();
  const itemPayload = { type: "login", title: "Alice bank", url: "https://bank.example", username: "alice-login", password: "ALICE-TOP-SECRET-2026", email: "", phone: "", description: "private note", customFields: [] };
  await createItem(alice.userId, {
    id: itemId,
    categoryId,
    payload: await encryptJson(itemPayload, alice.vaultKey, dataAad("item", alice.userId, itemId)),
    tags: [{ id: tagId, ...tagBlob }],
  });

  const notebookId = randomUUID();
  await createNotebook(alice.userId, {
    id: notebookId,
    payload: await encryptJson({ name: "Alice notebook", color: "#0f5c46", description: "" }, alice.vaultKey, dataAad("notebook", alice.userId, notebookId)),
  });
  const noteId = randomUUID();
  const notePayload = { title: "Alice private note", content: "NOTE-PLAINTEXT-MARKER-ALICE", type: "private", language: "plaintext" };
  await createNote(alice.userId, {
    id: noteId,
    notebookId,
    payload: await encryptJson(notePayload, alice.vaultKey, dataAad("note", alice.userId, noteId)),
    tags: [],
  });

  return { categoryId, itemId, noteId, notebookId, tagId, itemPayload, notePayload };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  bob = await createActiveUser(admin.userId, "bob");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
  bobHeaders = (await loginAs("bob", TEST_LOGIN_PASSWORD)).headers;
  fixture = await createFixture();
});

describe("security: authentication and IDOR/BOLA", () => {
  it("rejects unauthenticated access to every protected surface", async () => {
    const checks: Array<Promise<Response>> = [
      syncRoute(apiRequest("/api/vault/sync")),
      envelopesRoute(apiRequest("/api/vault/envelopes")),
      createItemRoute(apiRequest("/api/items", { body: {} })),
      patchItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "PATCH", body: { categoryId: null } }), ctx(fixture.itemId)),
      deleteItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "DELETE" }), ctx(fixture.itemId)),
      itemRevisionsRoute(apiRequest(`/api/items/${fixture.itemId}/revisions`), ctx(fixture.itemId)),
      restoreItemRoute(apiRequest(`/api/items/${fixture.itemId}/restore`), ctx(fixture.itemId)),
      purgeItemRoute(apiRequest(`/api/items/${fixture.itemId}/purge`, { method: "DELETE" }), ctx(fixture.itemId)),
      patchCategoryRoute(apiRequest(`/api/categories/${fixture.categoryId}`, { method: "PATCH", body: {} }), ctx(fixture.categoryId)),
      deleteCategoryRoute(apiRequest(`/api/categories/${fixture.categoryId}`, { method: "DELETE" }), ctx(fixture.categoryId)),
      patchNoteRoute(apiRequest(`/api/notes/${fixture.noteId}`, { method: "PATCH", body: {} }), ctx(fixture.noteId)),
      deleteNoteRoute(apiRequest(`/api/notes/${fixture.noteId}`, { method: "DELETE" }), ctx(fixture.noteId)),
      restoreNoteRoute(apiRequest(`/api/notes/${fixture.noteId}/restore`), ctx(fixture.noteId)),
      purgeNoteRoute(apiRequest(`/api/notes/${fixture.noteId}/purge`, { method: "DELETE" }), ctx(fixture.noteId)),
      patchNotebookRoute(apiRequest(`/api/notebooks/${fixture.notebookId}`, { method: "PATCH", body: {} }), ctx(fixture.notebookId)),
      deleteNotebookRoute(apiRequest(`/api/notebooks/${fixture.notebookId}`, { method: "DELETE" }), ctx(fixture.notebookId)),
      deleteTagRoute(apiRequest(`/api/tags/${fixture.tagId}`, { method: "DELETE" }), ctx(fixture.tagId)),
      addFavoriteRoute(apiRequest("/api/favorites", { body: { targetType: "item", targetId: fixture.itemId } })),
      removeFavoriteRoute(apiRequest("/api/favorites", { method: "DELETE", body: { targetType: "item", targetId: fixture.itemId } })),
      emptyTrashRoute(apiRequest("/api/trash", { method: "DELETE" })),
      accountSessionsRoute(apiRequest("/api/account/sessions")),
      otherSessionsRoute(apiRequest("/api/account/sessions", { method: "DELETE" })),
      accountSessionRoute(apiRequest("/api/account/sessions/some-session", { method: "DELETE" }), ctx("some-session")),
      passkeyRoute(apiRequest("/api/account/passkeys/some-passkey", { method: "DELETE" }), ctx("some-passkey")),
      adminDashboardRoute(apiRequest("/api/admin/dashboard")),
      adminUsersRoute(apiRequest("/api/admin/users")),
      adminCreateUserRoute(apiRequest("/api/admin/users", { body: { username: "intruder" } })),
      adminAuditRoute(apiRequest("/api/admin/audit")),
      adminPolicyRoute(apiRequest("/api/admin/policy")),
      adminPolicyPutRoute(apiRequest("/api/admin/policy", { method: "PUT", body: {} })),
      adminSystemRoute(apiRequest("/api/admin/system")),
      adminBackupRoute(apiRequest("/api/admin/backup")),
      adminBackupRestoreRoute(apiRequest("/api/admin/backup/restore", { body: { adminPassword: TEST_LOGIN_PASSWORD, backup: {} } })),
      userBackupsRoute(apiRequest("/api/vault/backups")),
      userBackupCreateRoute(apiRequest("/api/vault/backups", { body: { loginPassword: TEST_LOGIN_PASSWORD } })),
      userBackupDownloadRoute(apiRequest("/api/vault/backups/aegis-vault-user-backup-x.json"), nameCtx("aegis-vault-user-backup-x.json")),
      userBackupRestoreStoredRoute(
        apiRequest("/api/vault/backups/aegis-vault-user-backup-x.json/restore", { body: { loginPassword: TEST_LOGIN_PASSWORD } }),
        nameCtx("aegis-vault-user-backup-x.json"),
      ),
      userBackupRestoreUploadRoute(apiRequest("/api/vault/backups/restore", { body: { loginPassword: TEST_LOGIN_PASSWORD, backup: {} } })),
      adminSessionsRoute(apiRequest("/api/admin/sessions")),
      adminSessionRoute(apiRequest("/api/admin/sessions/some-session", { method: "DELETE", body: { adminPassword: TEST_LOGIN_PASSWORD } }), ctx("some-session")),
      adminUserVaultEnvelopesRoute(apiRequest("/api/admin/users/some-user/vault-envelopes"), ctx("some-user")),
      adminUserBackupRestoreRoute(
        apiRequest("/api/admin/users/some-user/backup/restore", { body: { adminPassword: TEST_LOGIN_PASSWORD, backup: {} } }),
        ctx("some-user"),
      ),
      masterEnvelopeRoute(apiRequest("/api/vault/master-envelope", { method: "PUT", body: {} })),
      recoveryEnvelopeRoute(apiRequest("/api/vault/recovery-envelope", { method: "PUT", body: {} })),
      keyVerifierRoute(apiRequest("/api/vault/key-verifier", { method: "POST", body: {} })),
    ];
    const responses = await Promise.all(checks);
    for (const response of responses) {
      expect(response.status, `unexpected status for ${response.url}`).toBe(401);
    }
  });

  it("prevents IDOR/BOLA: another user cannot read, change, favorite, restore or purge Alice's data", async () => {
    const newBlob = await encryptJson({ name: "hacked", color: "#000000", icon: "key", description: "" }, bob.vaultKey, dataAad("category", bob.userId, fixture.categoryId));

    // Bob's sync must not contain any of Alice's records.
    const bobSync = await readResponse<{ items: Array<{ id: string }>; notes: Array<{ id: string }>; categories: Array<{ id: string }>; tags: Array<{ id: string }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders })),
    );
    expect(bobSync.status).toBe(200);
    expect(bobSync.body.items.map((row) => row.id)).not.toContain(fixture.itemId);
    expect(bobSync.body.notes.map((row) => row.id)).not.toContain(fixture.noteId);
    expect(bobSync.body.categories.map((row) => row.id)).not.toContain(fixture.categoryId);
    expect(bobSync.body.tags.map((row) => row.id)).not.toContain(fixture.tagId);
    expect(JSON.stringify(bobSync.body)).not.toContain("ALICE-TOP-SECRET-2026");

    // Bob cannot mutate Alice's item, revisions, category, note, notebook or tag.
    const attempts: Array<Promise<Response>> = [
      patchItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "PATCH", headers: bobHeaders, body: { categoryId: null } }), ctx(fixture.itemId)),
      deleteItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.itemId)),
      itemRevisionsRoute(apiRequest(`/api/items/${fixture.itemId}/revisions`, { headers: bobHeaders }), ctx(fixture.itemId)),
      addFavoriteRoute(apiRequest("/api/favorites", { headers: bobHeaders, body: { targetType: "item", targetId: fixture.itemId } })),
      addFavoriteRoute(apiRequest("/api/favorites", { headers: bobHeaders, body: { targetType: "note", targetId: fixture.noteId } })),
      patchCategoryRoute(apiRequest(`/api/categories/${fixture.categoryId}`, { method: "PATCH", headers: bobHeaders, body: { payload: newBlob } }), ctx(fixture.categoryId)),
      deleteCategoryRoute(apiRequest(`/api/categories/${fixture.categoryId}`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.categoryId)),
      patchNoteRoute(apiRequest(`/api/notes/${fixture.noteId}`, { method: "PATCH", headers: bobHeaders, body: { notebookId: null } }), ctx(fixture.noteId)),
      deleteNoteRoute(apiRequest(`/api/notes/${fixture.noteId}`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.noteId)),
      patchNotebookRoute(apiRequest(`/api/notebooks/${fixture.notebookId}`, { method: "PATCH", headers: bobHeaders, body: { payload: newBlob } }), ctx(fixture.notebookId)),
      deleteNotebookRoute(apiRequest(`/api/notebooks/${fixture.notebookId}`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.notebookId)),
      deleteTagRoute(apiRequest(`/api/tags/${fixture.tagId}`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.tagId)),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(404);
    }

    // Trashed data stays protected from restore/purge by another user.
    const aliceTrashItem = await deleteItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "DELETE", headers: aliceHeaders }), ctx(fixture.itemId));
    expect(aliceTrashItem.status).toBe(200);
    const bobRestoreItem = await restoreItemRoute(apiRequest(`/api/items/${fixture.itemId}/restore`, { method: "POST", headers: bobHeaders }), ctx(fixture.itemId));
    expect(bobRestoreItem.status).toBe(404);
    const bobPurgeItem = await purgeItemRoute(apiRequest(`/api/items/${fixture.itemId}/purge`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.itemId));
    expect(bobPurgeItem.status).toBe(404);

    const aliceTrashNote = await deleteNoteRoute(apiRequest(`/api/notes/${fixture.noteId}`, { method: "DELETE", headers: aliceHeaders }), ctx(fixture.noteId));
    expect(aliceTrashNote.status).toBe(200);
    const bobRestoreNote = await restoreNoteRoute(apiRequest(`/api/notes/${fixture.noteId}/restore`, { method: "POST", headers: bobHeaders }), ctx(fixture.noteId));
    expect(bobRestoreNote.status).toBe(404);
    const bobPurgeNote = await purgeNoteRoute(apiRequest(`/api/notes/${fixture.noteId}/purge`, { method: "DELETE", headers: bobHeaders }), ctx(fixture.noteId));
    expect(bobPurgeNote.status).toBe(404);

    // Bob can only empty his own trash; Alice's records must remain untouched.
    const bobEmpty = await emptyTrashRoute(apiRequest("/api/trash", { method: "DELETE", headers: bobHeaders }));
    expect(bobEmpty.status).toBe(200);
    const aliceSync = await readResponse<{ items: Array<{ id: string; deletedAt: string | null }>; notes: Array<{ id: string; deletedAt: string | null }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })),
    );
    expect(aliceSync.body.items.find((row) => row.id === fixture.itemId)?.deletedAt).toBeTruthy();
    expect(aliceSync.body.notes.find((row) => row.id === fixture.noteId)?.deletedAt).toBeTruthy();
    expect(aliceSync.body.items.find((row) => row.id === fixture.itemId)?.id).toBe(fixture.itemId);
  });

  it("prevents role escalation and blocks public registration or admin HTTP backdoors", async () => {
    const adminCalls: Array<Promise<Response>> = [
      adminDashboardRoute(apiRequest("/api/admin/dashboard", { headers: bobHeaders })),
      adminUsersRoute(apiRequest("/api/admin/users", { headers: bobHeaders })),
      adminCreateUserRoute(apiRequest("/api/admin/users", { headers: bobHeaders, body: { username: "newadmin" } })),
      adminBlockRoute(apiRequest(`/api/admin/users/${alice.userId}/block`, { headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD, action: "block" } }), ctx(alice.userId)),
      adminDeleteUserRoute(apiRequest(`/api/admin/users/${alice.userId}`, { method: "DELETE", headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }), ctx(alice.userId)),
      adminAccessLinkRoute(apiRequest(`/api/admin/users/${alice.userId}/access-link`, { headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }), ctx(alice.userId)),
      adminRevokeSessionsRoute(apiRequest(`/api/admin/users/${alice.userId}/revoke-sessions`, { headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }), ctx(alice.userId)),
      adminAuditRoute(apiRequest("/api/admin/audit", { headers: bobHeaders })),
      adminPolicyRoute(apiRequest("/api/admin/policy", { headers: bobHeaders })),
      adminPolicyPutRoute(
        apiRequest("/api/admin/policy", {
          method: "PUT",
          headers: bobHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD, vaultAutoLockMinutes: 1, loginMaxAttempts: 20, loginWindowMinutes: 120, loginLockMinutes: 1 },
        }),
      ),
      adminSystemRoute(apiRequest("/api/admin/system", { headers: bobHeaders })),
      adminBackupRoute(apiRequest("/api/admin/backup", { headers: bobHeaders })),
      adminBackupRestoreRoute(apiRequest("/api/admin/backup/restore", { headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD, backup: {} } })),
      adminSessionsRoute(apiRequest("/api/admin/sessions", { headers: bobHeaders })),
      adminSessionRoute(apiRequest("/api/admin/sessions/some-session", { method: "DELETE", headers: bobHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }), ctx("some-session")),
    ];
    for (const response of await Promise.all(adminCalls)) {
      expect(response.status).toBe(403);
    }

    // Better Auth profile update must not let Bob promote himself.
    const updateResponse = await authPOST(
      apiRequest("/api/auth/update-user", { method: "POST", headers: bobHeaders, body: { name: "Bob", role: "admin", banned: false } }),
    );
    expect([200, 400, 403, 422]).toContain(updateResponse.status);
    const bobRow = (await getDb().select({ role: userTable.role, banned: userTable.banned }).from(userTable).where(eq(userTable.id, bob.userId)))[0];
    expect(bobRow?.role).toBe("user");
    expect(Boolean(bobRow?.banned)).toBe(false);
    const stillForbidden = await adminDashboardRoute(apiRequest("/api/admin/dashboard", { headers: bobHeaders }));
    expect(stillForbidden.status).toBe(403);

    // Disabled Better Auth backdoors and public registration must return 404.
    const beforeCount = (await getDb().select({ id: userTable.id }).from(userTable)).length;
    const disabledEndpoints: Array<Promise<Response>> = [
      authPOST(apiRequest("/api/auth/sign-up/email", { body: { email: "x@example.com", password: "Very-Long-Password-2026!", name: "x", username: "x" } })),
      authPOST(apiRequest("/api/auth/sign-in/username", { body: { username: "alice", password: TEST_LOGIN_PASSWORD } })),
      authPOST(apiRequest("/api/auth/sign-in/email", { body: { email: "x@example.com", password: "x" } })),
      authPOST(apiRequest("/api/auth/admin/create-user", { headers: adminHeaders, body: { email: "x@example.com", password: "Very-Long-Password-2026!", name: "x", role: "admin" } })),
      authPOST(apiRequest("/api/auth/admin/set-role", { headers: adminHeaders, body: { userId: bob.userId, role: "admin" } })),
      authPOST(apiRequest("/api/auth/admin/ban-user", { headers: adminHeaders, body: { userId: alice.userId } })),
      authPOST(apiRequest("/api/auth/admin/list-user-sessions", { headers: adminHeaders, body: { userId: alice.userId } })),
      authPOST(apiRequest("/api/auth/verify-password", { headers: adminHeaders, body: { password: TEST_LOGIN_PASSWORD } })),
      authPOST(apiRequest("/api/auth/request-password-reset", { body: { email: "x@example.com" } })),
    ];
    for (const response of await Promise.all(disabledEndpoints)) {
      expect([403, 404]).toContain(response.status);
    }
    const afterCount = (await getDb().select({ id: userTable.id }).from(userTable)).length;
    expect(afterCount).toBe(beforeCount);
  });

  it("rejects mass assignment through strict schemas", async () => {
    const payload = await encryptJson(fixture.itemPayload, alice.vaultKey, dataAad("item", alice.userId, randomUUID()));
    const newItem = await createItemRoute(
      apiRequest("/api/items", {
        headers: aliceHeaders,
        body: { id: randomUUID(), payload, userId: bob.userId, deletedAt: new Date().toISOString(), tags: [{ id: fixture.tagId, ...payload, userId: bob.userId }] },
      }),
    );
    expect(newItem.status).toBe(400);
    expect(errorCode((await readResponse(newItem)).body)).toBe("VALIDATION_ERROR");

    const newCategory = await apiRequest("/api/categories", {
      headers: aliceHeaders,
      body: { id: randomUUID(), parentId: null, payload: await encryptJson({ name: "evil", color: "#000000", icon: "key", description: "" }, alice.vaultKey, dataAad("category", alice.userId, randomUUID())), userId: bob.userId },
    });
    const categoryResponse = await createCategoryRoute(newCategory);
    expect(categoryResponse.status).toBe(400);

    const favorite = await addFavoriteRoute(apiRequest("/api/favorites", { headers: bobHeaders, body: { targetType: "item", targetId: fixture.itemId, userId: bob.userId } }));
    expect(favorite.status).toBe(400);

    // Admin endpoints reject unexpected fields as well.
    const policy = await adminPolicyPutRoute(
      apiRequest("/api/admin/policy", {
        method: "PUT",
        headers: adminHeaders,
        body: { adminPassword: TEST_LOGIN_PASSWORD, vaultAutoLockMinutes: 15, loginMaxAttempts: 5, loginWindowMinutes: 15, loginLockMinutes: 15, extra: true },
      }),
    );
    expect(policy.status).toBe(400);
  });

  it("user backups stay isolated: restore touches only the owner and a foreign backup is rebound", async () => {
    // Alice creates her own backup and then changes her data.
    const created = await readResponse<{ ok: boolean; backup: { name: string; rowCount: number } }>(
      await userBackupCreateRoute(apiRequest("/api/vault/backups", { headers: aliceHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(created.status).toBe(201);
    expect(created.body.backup.rowCount).toBeGreaterThan(0);
    const aliceBackupName = created.body.backup.name;

    // The backup file contains all of Alice's vault content: categories, items with encrypted
    // passwords, notebooks, notes and tags. It never contains auth tables or password hashes.
    const aliceDownload = await userBackupDownloadRoute(
      apiRequest(`/api/vault/backups/${aliceBackupName}`, { headers: aliceHeaders }),
      nameCtx(aliceBackupName),
    );
    expect(aliceDownload.status).toBe(200);
    const aliceBackupContent = await aliceDownload.text();
    const aliceBackup = JSON.parse(aliceBackupContent) as {
      ownerId: string;
      tables: Record<string, Array<Record<string, unknown>>>;
    };
    expect(aliceBackup.ownerId).toBe(alice.userId);
    for (const table of ["category", "tag", "notebook", "vault_item", "note", "item_revision", "favorite", "note_tag", "vault_item_tag"]) {
      expect(Object.keys(aliceBackup.tables)).toContain(table);
    }
    for (const table of ["user", "account", "session", "two_factor", "vault_key_envelope", "recovery_key_metadata", "trusted_device_envelope"]) {
      expect(Object.keys(aliceBackup.tables)).not.toContain(table);
    }
    expect(aliceBackupContent).not.toContain("ALICE-TOP-SECRET-2026");
    expect(aliceBackupContent).not.toContain("$argon2");
    expect(aliceBackup.tables.category?.some((row) => row.id === fixture.categoryId)).toBe(true);
    expect(aliceBackup.tables.tag?.some((row) => row.id === fixture.tagId)).toBe(true);
    expect(aliceBackup.tables.notebook?.some((row) => row.id === fixture.notebookId)).toBe(true);
    expect(aliceBackup.tables.note?.some((row) => row.id === fixture.noteId)).toBe(true);
    const itemRow = aliceBackup.tables.vault_item?.find((row) => row.id === fixture.itemId);
    expect(itemRow).toBeTruthy();
    const decryptedItem = await decryptJson<{ password: string }>(
      {
        ciphertext: String(itemRow!.ciphertext),
        nonce: String(itemRow!.nonce),
        cryptoVersion: itemRow!.crypto_version as "v1",
      },
      alice.vaultKey,
      dataAad("item", alice.userId, fixture.itemId),
    );
    expect(decryptedItem.password).toBe("ALICE-TOP-SECRET-2026");

    const deleted = await deleteItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "DELETE", headers: aliceHeaders }), ctx(fixture.itemId));
    expect(deleted.status).toBe(200);

    // Alice restores her stored backup: item comes back, Bob's data stays intact.
    const restored = await userBackupRestoreStoredRoute(
      apiRequest(`/api/vault/backups/${aliceBackupName}/restore`, { headers: aliceHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } }),
      nameCtx(aliceBackupName),
    );
    expect(restored.status).toBe(200);
    const aliceSync = await readResponse<{ items: Array<{ id: string; deletedAt: string | null }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })),
    );
    expect(aliceSync.body.items.find((row) => row.id === fixture.itemId)?.deletedAt).toBeNull();

    // Bob cannot download or restore Alice's stored file by name.
    const bobDownload = await userBackupDownloadRoute(
      apiRequest(`/api/vault/backups/${aliceBackupName}`, { headers: bobHeaders }),
      nameCtx(aliceBackupName),
    );
    expect(bobDownload.status).toBe(404);
    const bobRestoreAlice = await userBackupRestoreStoredRoute(
      apiRequest(`/api/vault/backups/${aliceBackupName}/restore`, { headers: bobHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } }),
      nameCtx(aliceBackupName),
    );
    expect(bobRestoreAlice.status).toBe(404);

    // Bob creates his own backup with a private item; Alice uploads it into her account.
    const bobItemId = randomUUID();
    await createItem(bob.userId, {
      id: bobItemId,
      categoryId: null,
      payload: await encryptJson(
        { type: "login", title: "Bob bank", url: "", username: "bob-login", password: "BOB-SECRET-2026", email: "", phone: "", description: "", customFields: [] },
        bob.vaultKey,
        dataAad("item", bob.userId, bobItemId),
      ),
      tags: [],
    });
    const bobCreated = await readResponse<{ backup: { name: string } }>(
      await userBackupCreateRoute(apiRequest("/api/vault/backups", { headers: bobHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(bobCreated.status).toBe(201);
    const bobDownloadRes = await userBackupDownloadRoute(
      apiRequest(`/api/vault/backups/${bobCreated.body.backup.name}`, { headers: bobHeaders }),
      nameCtx(bobCreated.body.backup.name),
    );
    expect(bobDownloadRes.status).toBe(200);
    const bobBackup = JSON.parse(await bobDownloadRes.text()) as Record<string, unknown>;
    const foreignAttempt = await userBackupRestoreUploadRoute(
      apiRequest("/api/vault/backups/restore", {
        headers: aliceHeaders,
        body: { loginPassword: TEST_LOGIN_PASSWORD, backup: bobBackup },
      }),
    );
    expect(foreignAttempt.status).toBe(200);

    // Alice gets Bob's rows rebound to her account with new row ids; her old data is replaced.
    const aliceSyncAfter = await readResponse<{ items: Array<{ id: string }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })),
    );
    expect(aliceSyncAfter.body.items).toHaveLength(1);
    expect(aliceSyncAfter.body.items[0]?.id).not.toBe(bobItemId);
    expect(aliceSyncAfter.body.items.map((row) => row.id)).not.toContain(fixture.itemId);

    // Bob still has his own record with the original id.
    const bobSync = await readResponse<{ items: Array<{ id: string }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders })),
    );
    expect(bobSync.status).toBe(200);
    expect(bobSync.body.items.map((row) => row.id)).toContain(bobItemId);
    expect(JSON.stringify(bobSync.body)).not.toContain(fixture.itemId);
    const bobRow = (await getDb().select({ id: userTable.id }).from(userTable).where(eq(userTable.id, bob.userId)))[0];
    expect(bobRow?.id).toBe(bob.userId);
  });

  it("restores a user backup from an older version with removed and missing columns", async () => {
    const created = await readResponse<{ backup: { name: string } }>(
      await userBackupCreateRoute(apiRequest("/api/vault/backups", { headers: aliceHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(created.status).toBe(201);
    const backupName = created.body.backup.name;
    const download = await userBackupDownloadRoute(
      apiRequest(`/api/vault/backups/${backupName}`, { headers: aliceHeaders }),
      nameCtx(backupName),
    );
    expect(download.status).toBe(200);
    const backup = JSON.parse(await download.text()) as {
      appVersion?: string;
      ownerId: string;
      tables: Record<string, Array<Record<string, unknown>>>;
    };

    const deleted = await deleteItemRoute(apiRequest(`/api/items/${fixture.itemId}`, { method: "DELETE", headers: aliceHeaders }), ctx(fixture.itemId));
    expect(deleted.status).toBe(200);

    // Old version: a column was removed since then, and a column added later is absent from the
    // backup. The removed column is dropped and the missing one is filled from the DB default.
    backup.appVersion = "1.0.0";
    for (const rows of Object.values(backup.tables)) {
      for (const row of rows) {
        row.legacy_removed_column = "old-value";
        delete row.crypto_version;
      }
    }
    const restored = await userBackupRestoreUploadRoute(
      apiRequest("/api/vault/backups/restore", {
        headers: aliceHeaders,
        body: { loginPassword: TEST_LOGIN_PASSWORD, backup },
      }),
    );
    expect(restored.status).toBe(200);
    const sync = await readResponse<{
      items: Array<{ id: string; deletedAt: string | null }>;
      categories: Array<{ id: string; cryptoVersion: string }>;
    }>(await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })));
    expect(sync.status).toBe(200);
    expect(sync.body.items.find((row) => row.id === fixture.itemId)?.deletedAt).toBeNull();
    expect(sync.body.categories.find((row) => row.id === fixture.categoryId)?.cryptoVersion).toBe("v1");

    // A missing required column without a default rejects the whole backup before writes.
    for (const row of backup.tables.vault_item ?? []) delete row.ciphertext;
    const rejected = await userBackupRestoreUploadRoute(
      apiRequest("/api/vault/backups/restore", {
        headers: aliceHeaders,
        body: { loginPassword: TEST_LOGIN_PASSWORD, backup },
      }),
    );
    expect(rejected.status).toBe(400);
    expect(errorCode((await readResponse(rejected)).body)).toBe("BAD_REQUEST");
  });

  it("admin restores a user backup into another account only after admin password", async () => {
    const carol = await createActiveUser(admin.userId, "carol");
    const created = await readResponse<{ backup: { name: string } }>(
      await userBackupCreateRoute(apiRequest("/api/vault/backups", { headers: aliceHeaders, body: { loginPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(created.status).toBe(201);
    const download = await userBackupDownloadRoute(
      apiRequest(`/api/vault/backups/${created.body.backup.name}`, { headers: aliceHeaders }),
      nameCtx(created.body.backup.name),
    );
    expect(download.status).toBe(200);
    const aliceBackup = JSON.parse(await download.text()) as Record<string, unknown>;

    // A regular user cannot read another user's vault envelopes or restore into another account.
    const userEnvelopes = await adminUserVaultEnvelopesRoute(
      apiRequest(`/api/admin/users/${carol.userId}/vault-envelopes`, { headers: aliceHeaders }),
      ctx(carol.userId),
    );
    expect(userEnvelopes.status).toBe(403);
    const userRestore = await adminUserBackupRestoreRoute(
      apiRequest(`/api/admin/users/${carol.userId}/backup/restore`, {
        headers: aliceHeaders,
        body: { adminPassword: TEST_LOGIN_PASSWORD, backup: aliceBackup },
      }),
      ctx(carol.userId),
    );
    expect(userRestore.status).toBe(403);

    const envelopesRes = await readResponse<{ vaultId: string; master: Record<string, unknown> }>(
      await adminUserVaultEnvelopesRoute(
        apiRequest(`/api/admin/users/${carol.userId}/vault-envelopes`, { headers: adminHeaders }),
        ctx(carol.userId),
      ),
    );
    expect(envelopesRes.status).toBe(200);
    expect(envelopesRes.body.vaultId).toBeTruthy();
    expect(typeof envelopesRes.body.master.ciphertext).toBe("string");

    // Wrong admin password is rejected before any write.
    const wrongPassword = await adminUserBackupRestoreRoute(
      apiRequest(`/api/admin/users/${carol.userId}/backup/restore`, {
        headers: adminHeaders,
        body: { adminPassword: "Wrong-Password-2026!", backup: aliceBackup },
      }),
      ctx(carol.userId),
    );
    expect(wrongPassword.status).toBe(403);
    expect(errorCode((await readResponse(wrongPassword)).body)).toBe("REAUTH_REQUIRED");
    await clearAdminReauth();

    const restored = await adminUserBackupRestoreRoute(
      apiRequest(`/api/admin/users/${carol.userId}/backup/restore`, {
        headers: adminHeaders,
        body: { adminPassword: TEST_LOGIN_PASSWORD, backup: aliceBackup },
      }),
      ctx(carol.userId),
    );
    expect(restored.status).toBe(200);

    // Carol got Alice's rows rebound to her account with new ids; Alice keeps her own data.
    const carolHeaders = (await loginAs("carol", TEST_LOGIN_PASSWORD)).headers;
    const carolSync = await readResponse<{ items: Array<{ id: string }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: carolHeaders })),
    );
    expect(carolSync.status).toBe(200);
    expect(carolSync.body.items).toHaveLength(1);
    expect(carolSync.body.items[0]?.id).not.toBe(fixture.itemId);
    const aliceSync = await readResponse<{ items: Array<{ id: string }> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })),
    );
    expect(aliceSync.body.items.map((row) => row.id)).toContain(fixture.itemId);
  });

  it("admin operations require re-authentication, cannot target the admin, and blocking kills sessions", async () => {
    const noPassword = await adminBlockRoute(apiRequest(`/api/admin/users/${bob.userId}/block`, { headers: adminHeaders, body: { action: "block" } }), ctx(bob.userId));
    expect(noPassword.status).toBe(400);

    const wrongPassword = await adminBlockRoute(
      apiRequest(`/api/admin/users/${bob.userId}/block`, { headers: adminHeaders, body: { adminPassword: "Wrong-Password-2026!", action: "block" } }),
      ctx(bob.userId),
    );
    const wrongBody = await readResponse(wrongPassword);
    expect(wrongPassword.status).toBe(403);
    expect(errorCode(wrongBody.body)).toBe("REAUTH_REQUIRED");

    // Creating a user also requires step-up re-authentication.
    const createNoPassword = await adminCreateUserRoute(
      apiRequest("/api/admin/users", { headers: adminHeaders, body: { username: "new.user" } }),
    );
    expect(createNoPassword.status).toBe(400);
    const createWrongPassword = await adminCreateUserRoute(
      apiRequest("/api/admin/users", { headers: adminHeaders, body: { username: "new.user", adminPassword: "Wrong-Password-2026!" } }),
    );
    const createWrongBody = await readResponse(createWrongPassword);
    expect(createWrongPassword.status).toBe(403);
    expect(errorCode(createWrongBody.body)).toBe("REAUTH_REQUIRED");
    await clearAdminReauth();
    const createOk = await adminCreateUserRoute(
      apiRequest("/api/admin/users", { headers: adminHeaders, body: { username: "new.user", adminPassword: TEST_LOGIN_PASSWORD } }),
    );
    const createOkBody = await readResponse<{ user?: { id: string; username: string; status: string }; inviteUrl?: string }>(createOk);
    expect(createOk.status).toBe(201);
    expect(createOkBody.body.user?.username).toBe("new.user");
    expect(createOkBody.body.user?.status).toBe("pending");
    expect(createOkBody.body.inviteUrl).toContain("/invite/");
    const createdRow = (await getDb().select({ status: userTable.status, role: userTable.role }).from(userTable).where(eq(userTable.username, "new.user")))[0];
    expect(createdRow?.status).toBe("pending");
    expect(createdRow?.role).toBe("user");
    await clearAdminReauth();

    // Admin may not block or delete their own account.
    const selfBlock = await adminBlockRoute(
      apiRequest(`/api/admin/users/${admin.userId}/block`, { headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD, action: "block" } }),
      ctx(admin.userId),
    );
    expect(selfBlock.status).toBe(403);
    const selfDelete = await adminDeleteUserRoute(
      apiRequest(`/api/admin/users/${admin.userId}`, { method: "DELETE", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }),
      ctx(admin.userId),
    );
    expect(selfDelete.status).toBe(403);

    // Admin session revocation also requires step-up re-auth and protects the current session.
    const listed = await readResponse<{ sessions: Array<{ id: string; userId: string; current: boolean }> }>(
      await adminSessionsRoute(apiRequest("/api/admin/sessions", { headers: adminHeaders })),
    );
    expect(listed.status).toBe(200);
    const adminSessionId = listed.body.sessions.find((row) => row.current)?.id;
    const bobSessionId = listed.body.sessions.find((row) => row.userId === bob.userId)?.id;
    expect(adminSessionId).toBeTruthy();
    expect(bobSessionId).toBeTruthy();
    const noReauth = await adminSessionRoute(
      apiRequest(`/api/admin/sessions/${bobSessionId}`, { method: "DELETE", headers: adminHeaders, body: { adminPassword: "Wrong-Password-2026!" } }),
      ctx(bobSessionId!),
    );
    expect(noReauth.status).toBe(403);
    expect(errorCode((await readResponse(noReauth)).body)).toBe("REAUTH_REQUIRED");
    const selfSession = await adminSessionRoute(
      apiRequest(`/api/admin/sessions/${adminSessionId}`, { method: "DELETE", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }),
      ctx(adminSessionId!),
    );
    expect(selfSession.status).toBe(403);
    await clearAdminReauth();
    const revokeBob = await adminSessionRoute(
      apiRequest(`/api/admin/sessions/${bobSessionId}`, { method: "DELETE", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } }),
      ctx(bobSessionId!),
    );
    expect(revokeBob.status).toBe(200);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders }))).status).toBe(401);
    bobHeaders = (await loginAs("bob", TEST_LOGIN_PASSWORD)).headers;

    // Legitimate block: Bob's existing session stops working immediately.
    await clearAdminReauth();
    const ok = await adminBlockRoute(
      apiRequest(`/api/admin/users/${bob.userId}/block`, { headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD, action: "block", reason: "security test" } }),
      ctx(bob.userId),
    );
    expect(ok.status).toBe(200);
    const bobAfterBlock = await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders }));
    expect([401, 403]).toContain(bobAfterBlock.status);

    // Unblock restores access only after a fresh login.
    await clearAdminReauth();
    const unblock = await adminBlockRoute(
      apiRequest(`/api/admin/users/${bob.userId}/block`, { headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD, action: "unblock" } }),
      ctx(bob.userId),
    );
    expect(unblock.status).toBe(200);
    const bobOldSession = await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders }));
    expect(bobOldSession.status).toBe(401);
    const fresh = await loginAs("bob", TEST_LOGIN_PASSWORD);
    const bobNewSession = await syncRoute(apiRequest("/api/vault/sync", { headers: fresh.headers }));
    expect(bobNewSession.status).toBe(200);
  });
});

describe("vault envelope step-up confirmation", () => {
  it("rejects envelope replacement without a login password or with a wrong password", async () => {
    const newMaster = await wrapVaultKey(alice.vaultKey, "New-Master-Password-2026!", alice.vaultId);
    const newRecovery = await wrapVaultKeyWithRecovery(
      alice.vaultKey,
      await generateRecoveryKey(),
      alice.vaultId,
    );
    const beforeMaster = (
      await getDb().select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, alice.vaultId))
    )[0]!;
    const beforeRecovery = (
      await getDb().select().from(recoveryKeyMetadata).where(eq(recoveryKeyMetadata.vaultId, alice.vaultId))
    )[0]!;

    const attempts = () => [
      {
        name: "master-envelope",
        send: (body: Record<string, unknown>) =>
          masterEnvelopeRoute(
            apiRequest("/api/vault/master-envelope", { method: "PUT", headers: aliceHeaders, body }),
          ),
      },
      {
        name: "master-password/change",
        send: (body: Record<string, unknown>) =>
          masterChangeRoute(
            apiRequest("/api/vault/master-password/change", { method: "POST", headers: aliceHeaders, body }),
          ),
      },
      {
        name: "recovery-envelope",
        send: (body: Record<string, unknown>) =>
          recoveryEnvelopeRoute(
            apiRequest("/api/vault/recovery-envelope", { method: "PUT", headers: aliceHeaders, body }),
          ),
      },
    ];
    const payload = (name: string) =>
      name === "recovery-envelope" ? { recoveryEnvelope: newRecovery } : { masterEnvelope: newMaster };

    for (const attempt of attempts()) {
      const missing = await readResponse(
        await attempt.send({ ...payload(attempt.name), keyVerifier: alice.keyVerifier }),
      );
      expect(missing.status, `${attempt.name}: no password`).toBe(400);
      expect(errorCode(missing.body)).toBe("VALIDATION_ERROR");

      const wrong = await readResponse(
        await attempt.send({
          ...payload(attempt.name),
          loginPassword: "Wrong-Login-Password-2026!",
          keyVerifier: alice.keyVerifier,
        }),
      );
      expect(wrong.status, `${attempt.name}: wrong password`).toBe(403);
      expect(errorCode(wrong.body)).toBe("REAUTH_REQUIRED");
    }

    // Envelopes remain untouched after all rejected attempts.
    const afterMaster = (
      await getDb().select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, alice.vaultId))
    )[0]!;
    const afterRecovery = (
      await getDb().select().from(recoveryKeyMetadata).where(eq(recoveryKeyMetadata.vaultId, alice.vaultId))
    )[0]!;
    expect(afterMaster.ciphertext).toBe(beforeMaster.ciphertext);
    expect(afterMaster.nonce).toBe(beforeMaster.nonce);
    expect(afterMaster.salt).toBe(beforeMaster.salt);
    expect(afterRecovery.ciphertext).toBe(beforeRecovery.ciphertext);
    expect(afterRecovery.nonce).toBe(beforeRecovery.nonce);
    expect(afterRecovery.salt).toBe(beforeRecovery.salt);

    // A wrong vault-key confirmation is rejected even with the correct login password.
    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const wrongKeyVerifier = await computeVaultKeyVerifier(await generateVaultKey(), alice.vaultId);
    for (const attempt of attempts()) {
      const res = await readResponse(
        await attempt.send({
          ...payload(attempt.name),
          loginPassword: TEST_LOGIN_PASSWORD,
          keyVerifier: wrongKeyVerifier,
        }),
      );
      expect(res.status, `${attempt.name}: wrong key verifier`).toBe(403);
      expect(errorCode(res.body)).toBe("FORBIDDEN");
    }
    const afterWrongKey = (
      await getDb().select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, alice.vaultId))
    )[0]!;
    expect(afterWrongKey.ciphertext).toBe(beforeMaster.ciphertext);

    // Correct login password and current vault-key confirmation succeed.
    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const changedMaster = await readResponse(
      await masterEnvelopeRoute(
        apiRequest("/api/vault/master-envelope", {
          method: "PUT",
          headers: aliceHeaders,
          body: { masterEnvelope: newMaster, loginPassword: TEST_LOGIN_PASSWORD, keyVerifier: alice.keyVerifier },
        }),
      ),
    );
    expect(changedMaster.status).toBe(200);
    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const changedRecovery = await readResponse(
      await recoveryEnvelopeRoute(
        apiRequest("/api/vault/recovery-envelope", {
          method: "PUT",
          headers: aliceHeaders,
          body: {
            recoveryEnvelope: newRecovery,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: alice.keyVerifier,
          },
        }),
      ),
    );
    expect(changedRecovery.status).toBe(200);
  });
});

describe("legacy vault key confirmation initialization", () => {
  it("initializes the verifier after unlock and never depends on the first password change", async () => {
    // Simulate a vault created before key_verifier existed.
    await getDb().update(vault).set({ keyVerifier: null }).where(eq(vault.id, alice.vaultId));

    const envelopesBefore = await readResponse<{ keyVerifierInitialized: boolean }>(
      await envelopesRoute(apiRequest("/api/vault/envelopes", { headers: aliceHeaders })),
    );
    expect(envelopesBefore.status).toBe(200);
    expect(envelopesBefore.body.keyVerifierInitialized).toBe(false);

    // An envelope change must not silently bind an arbitrary verifier for a legacy vault.
    const newMaster = await wrapVaultKey(alice.vaultKey, "New-Master-Password-2026!", alice.vaultId);
    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const changeBeforeInit = await readResponse(
      await masterChangeRoute(
        apiRequest("/api/vault/master-password/change", {
          method: "POST",
          headers: aliceHeaders,
          body: {
            masterEnvelope: newMaster,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: alice.keyVerifier,
          },
        }),
      ),
    );
    expect(changeBeforeInit.status).toBe(403);
    expect(errorCode(changeBeforeInit.body)).toBe("FORBIDDEN");
    const afterRejectedChange = await getDb()
      .select({ keyVerifier: vault.keyVerifier })
      .from(vault)
      .where(eq(vault.id, alice.vaultId));
    expect(afterRejectedChange[0]?.keyVerifier).toBeNull();

    // Initialization is authenticated and accepts only a well-formed verifier.
    const invalid = await readResponse(
      await keyVerifierRoute(
        apiRequest("/api/vault/key-verifier", {
          method: "POST",
          headers: aliceHeaders,
          body: { keyVerifier: "not-a-verifier" },
        }),
      ),
    );
    expect(invalid.status).toBe(400);

    const initialized = await readResponse<{ ok: boolean; initialized: boolean }>(
      await keyVerifierRoute(
        apiRequest("/api/vault/key-verifier", {
          method: "POST",
          headers: aliceHeaders,
          body: { keyVerifier: alice.keyVerifier },
        }),
      ),
    );
    expect(initialized.status).toBe(200);
    expect(initialized.body).toEqual({ ok: true, initialized: true });
    const storedAfterInit = await getDb()
      .select({ keyVerifier: vault.keyVerifier })
      .from(vault)
      .where(eq(vault.id, alice.vaultId));
    expect(storedAfterInit[0]?.keyVerifier).toBe(alice.keyVerifier);

    const envelopesAfter = await readResponse<{ keyVerifierInitialized: boolean }>(
      await envelopesRoute(apiRequest("/api/vault/envelopes", { headers: aliceHeaders })),
    );
    expect(envelopesAfter.body.keyVerifierInitialized).toBe(true);

    // Re-initialization is idempotent for the same verifier, but cannot overwrite it.
    const repeated = await readResponse<{ ok: boolean; initialized: boolean }>(
      await keyVerifierRoute(
        apiRequest("/api/vault/key-verifier", {
          method: "POST",
          headers: aliceHeaders,
          body: { keyVerifier: alice.keyVerifier },
        }),
      ),
    );
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual({ ok: true, initialized: false });

    const wrongKeyVerifier = await computeVaultKeyVerifier(await generateVaultKey(), alice.vaultId);
    const overwrite = await readResponse(
      await keyVerifierRoute(
        apiRequest("/api/vault/key-verifier", {
          method: "POST",
          headers: aliceHeaders,
          body: { keyVerifier: wrongKeyVerifier },
        }),
      ),
    );
    expect(overwrite.status).toBe(409);
    expect(errorCode(overwrite.body)).toBe("CONFLICT");
    const storedAfterOverwrite = await getDb()
      .select({ keyVerifier: vault.keyVerifier })
      .from(vault)
      .where(eq(vault.id, alice.vaultId));
    expect(storedAfterOverwrite[0]?.keyVerifier).toBe(alice.keyVerifier);

    // After explicit initialization, the first password change verifies the stored verifier.
    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const wrongChange = await readResponse(
      await masterChangeRoute(
        apiRequest("/api/vault/master-password/change", {
          method: "POST",
          headers: aliceHeaders,
          body: {
            masterEnvelope: newMaster,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: wrongKeyVerifier,
          },
        }),
      ),
    );
    expect(wrongChange.status).toBe(403);
    expect(errorCode(wrongChange.body)).toBe("FORBIDDEN");

    await getRedis().del(`aegis:rl:vault:reauth:${alice.userId}`);
    const changed = await readResponse<{ ok: boolean; keyVersion: number }>(
      await masterChangeRoute(
        apiRequest("/api/vault/master-password/change", {
          method: "POST",
          headers: aliceHeaders,
          body: {
            masterEnvelope: newMaster,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: alice.keyVerifier,
          },
        }),
      ),
    );
    expect(changed.status).toBe(200);
    expect(changed.body.keyVersion).toBe(2);
  });
});
