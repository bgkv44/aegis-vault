import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { account, auditLog, securityEvent, twoFactor, user as userTable } from "@/lib/db/schema";
import { getRedis } from "@/lib/redis";
import { dataAad } from "@/lib/crypto/constants";
import { encryptJson } from "@/lib/crypto/vault";
import { createCategory } from "@/lib/services/categories";
import { createItem, trashItem, updateItem } from "@/lib/services/items";
import { createNotebook, createNote } from "@/lib/services/notes";
import {
  TEST_LOGIN_PASSWORD,
  TEST_MASTER_PASSWORD,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  testHeaders,
  type ActivatedUser,
} from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

import { POST as loginRoute } from "@/app/api/auth/login/route";
import { GET as syncRoute } from "@/app/api/vault/sync/route";
import { GET as envelopesRoute } from "@/app/api/vault/envelopes/route";
import { GET as adminUsersRoute } from "@/app/api/admin/users/route";
import { GET as adminAuditRoute } from "@/app/api/admin/audit/route";
import { GET as adminSessionsRoute } from "@/app/api/admin/sessions/route";
import { GET as sessionsRoute } from "@/app/api/account/sessions/route";
import { POST as adminBackupCreateRoute } from "@/app/api/admin/backup/route";
import { POST as adminBackupDownloadRoute } from "@/app/api/admin/backup/[name]/route";
import { POST as adminBackupRestoreRoute } from "@/app/api/admin/backup/restore/route";
import { POST as adminBackupRestoreStoredRoute } from "@/app/api/admin/backup/[name]/restore/route";

const MARKERS = {
  itemPassword: "ITEM-SECRET-MARKER-9f3a7c",
  itemTitle: "ITEM-TITLE-MARKER-3d1b",
  revision: "REVISION-SECRET-MARKER-8b2c4e",
  note: "NOTE-SECRET-MARKER-7d1e5f",
  category: "CATEGORY-SECRET-MARKER-4a5b6c",
  notebook: "NOTEBOOK-SECRET-MARKER-6c7d8e",
  tag: "TAG-SECRET-MARKER-2e3f4d",
  description: "DESCRIPTION-SECRET-MARKER-1f2a3b",
};

const TWO_FACTOR_SECRET_MARKER = "JBSWY3DPEHPK3PXP-TWO-FACTOR-SECRET-MARKER";
const TWO_FACTOR_BACKUP_CODE_MARKER = "TWO-FACTOR-BACKUP-CODE-HASH-MARKER";

const ALL_SECRET_MARKERS = [
  ...Object.values(MARKERS),
  TEST_MASTER_PASSWORD,
  TEST_LOGIN_PASSWORD,
];

let admin: ActivatedUser;
let alice: ActivatedUser;
let adminHeaders: Headers;
let aliceHeaders: Headers;

async function seedEncryptedData(): Promise<{ itemId: string; noteId: string }> {
  const categoryId = randomUUID();
  await createCategory(alice.userId, {
    id: categoryId,
    parentId: null,
    payload: await encryptJson(
      { name: MARKERS.category, color: "#0f5c46", icon: "key", description: MARKERS.description },
      alice.vaultKey,
      dataAad("category", alice.userId, categoryId),
    ),
  });

  const tagId = randomUUID();
  const tagBlob = await encryptJson({ name: MARKERS.tag }, alice.vaultKey, dataAad("tag", alice.userId, tagId));
  const itemId = randomUUID();
  const firstPayload = {
    type: "login",
    title: MARKERS.itemTitle,
    url: "https://bank.example",
    username: "alice-secret-username",
    password: MARKERS.revision,
    email: "",
    phone: "",
    description: MARKERS.description,
    customFields: [{ label: "PIN", value: MARKERS.revision, secret: true }],
  };
  await createItem(alice.userId, {
    id: itemId,
    categoryId,
    payload: await encryptJson(firstPayload, alice.vaultKey, dataAad("item", alice.userId, itemId)),
    tags: [{ id: tagId, ...tagBlob }],
  });

  // Update writes the previous ciphertext to item_revision and a fresh ciphertext to vault_item.
  const secondPayload = { ...firstPayload, password: MARKERS.itemPassword };
  await updateItem(alice.userId, itemId, {
    payload: await encryptJson(secondPayload, alice.vaultKey, dataAad("item", alice.userId, itemId)),
  });

  // A second item goes to trash.
  const trashedId = randomUUID();
  await createItem(alice.userId, {
    id: trashedId,
    categoryId,
    payload: await encryptJson({ ...secondPayload, title: "Trashed" }, alice.vaultKey, dataAad("item", alice.userId, trashedId)),
    tags: [],
  });
  await trashItem(alice.userId, trashedId);

  const notebookId = randomUUID();
  await createNotebook(alice.userId, {
    id: notebookId,
    payload: await encryptJson(
      { name: MARKERS.notebook, color: "#0f5c46", description: MARKERS.description },
      alice.vaultKey,
      dataAad("notebook", alice.userId, notebookId),
    ),
  });
  const noteId = randomUUID();
  await createNote(alice.userId, {
    id: noteId,
    notebookId,
    payload: await encryptJson(
      { title: MARKERS.note, content: `<h1>${MARKERS.note}</h1><script>alert(1)</script>`, type: "private", language: "html" },
      alice.vaultKey,
      dataAad("note", alice.userId, noteId),
    ),
    tags: [],
  });
  return { itemId, noteId };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  await createActiveUser(admin.userId, "bob");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
});

describe("security: data at rest and secret leakage", () => {
  it("stores no plaintext vault data, master password, login password or recovery key in any table", async () => {
    await seedEncryptedData();

    // Generate audit and security events through real API calls.
    await loginRoute(apiRequest("/api/auth/login", { headers: testHeaders({ "x-forwarded-for": "203.0.113.90" }), body: { username: "alice", password: "Wrong-Password-2026!" } }));
    await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders }));
    await adminAuditRoute(apiRequest("/api/admin/audit", { headers: adminHeaders }));

    const db = getDb();
    const tableRows = (await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
    )) as unknown as Array<{ table_name: string }>;
    expect(tableRows.length).toBeGreaterThan(10);

    const markersToCheck = [...ALL_SECRET_MARKERS, alice.recoveryKey];
    let totalRowsScanned = 0;
    for (const { table_name: tableName } of tableRows) {
      const rows = (await db.execute(sql.raw(`select row_to_json(t)::text as j from "${tableName}" t`))) as unknown as Array<{ j: string }>;
      totalRowsScanned += rows.length;
      const dump = rows.map((row) => row.j).join("\n");
      for (const marker of markersToCheck) {
        expect(dump.includes(marker), `plaintext marker leaked in table ${tableName}`).toBe(false);
      }
    }
    expect(totalRowsScanned).toBeGreaterThan(20);

    // Login passwords are stored only as Argon2id hashes.
    const accounts = await db
      .select({ userId: account.userId, password: account.password, providerId: account.providerId })
      .from(account)
      .where(eq(account.userId, alice.userId));
    const credential = accounts.find((row) => row.providerId === "credential");
    expect(credential?.password).toBeTruthy();
    expect(credential!.password!.startsWith("$argon2id$")).toBe(true);
    expect(credential!.password).not.toContain(TEST_LOGIN_PASSWORD);
    expect(credential!.password!.length).toBeGreaterThan(80);

    // Audit/security records exist, but contain no passwords or vault markers.
    const audits = await db.select().from(auditLog);
    const events = await db.select().from(securityEvent);
    expect(audits.length).toBeGreaterThan(0);
    expect(events.length).toBeGreaterThan(0);
    const auditDump = JSON.stringify({ audits, events });
    for (const marker of markersToCheck) expect(auditDump).not.toContain(marker);
    expect(auditDump).not.toContain("$argon2");

    // Vault encryption itself is intact: envelope rows contain ciphertext, never the master password or vault key.
    const envelopes = await envelopesRoute(apiRequest("/api/vault/envelopes", { headers: aliceHeaders }));
    const envelopeText = await envelopes.text();
    expect(envelopes.status).toBe(200);
    expect(envelopeText).not.toContain(TEST_MASTER_PASSWORD);
    expect(envelopeText).not.toContain(alice.recoveryKey);
    expect(envelopeText).not.toContain("passwordHash");
  });

  it("returns only ciphertext in sync responses and exposes no hashes, tokens or secrets in API responses", async () => {
    await seedEncryptedData();
    const aliceCookie = aliceHeaders.get("cookie") ?? "";
    const sessionToken = aliceCookie.match(/aegis\.session_token=([^;]+)/)?.[1];
    expect(sessionToken).toBeTruthy();

    const sync = await readResponse<{ items: Array<Record<string, unknown>>; notes: Array<Record<string, unknown>> }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders })),
    );
    expect(sync.status).toBe(200);
    const syncText = JSON.stringify(sync.body);
    for (const marker of [...ALL_SECRET_MARKERS, alice.recoveryKey]) expect(syncText).not.toContain(marker);
    expect(sync.body.items.length).toBe(2);
    expect(sync.body.notes.length).toBe(1);
    const firstItem = sync.body.items[0]!;
    expect(typeof firstItem.ciphertext).toBe("string");
    expect(typeof firstItem.nonce).toBe("string");
    expect(Object.keys(firstItem)).not.toContain("payload");
    expect(Object.keys(firstItem)).not.toContain("password");
    expect(Object.keys(firstItem)).not.toContain("title");
    // XSS markup is only ever inside ciphertext.
    expect(syncText).not.toContain("<script>");

    const adminResponses: Array<Promise<Response>> = [
      adminUsersRoute(apiRequest("/api/admin/users", { headers: adminHeaders })),
      adminAuditRoute(apiRequest("/api/admin/audit?pageSize=100", { headers: adminHeaders })),
      adminSessionsRoute(apiRequest("/api/admin/sessions", { headers: adminHeaders })),
      sessionsRoute(apiRequest("/api/account/sessions", { headers: aliceHeaders })),
    ];
    for (const response of await Promise.all(adminResponses)) {
      const text = await response.text();
      expect(response.status).toBe(200);
      for (const marker of [...ALL_SECRET_MARKERS, alice.recoveryKey]) expect(text).not.toContain(marker);
      expect(text).not.toContain("$argon2");
      expect(text).not.toContain("passwordHash");
      expect(text).not.toContain("recoveryKey");
      expect(text).not.toContain(sessionToken!);
      expect(text).not.toContain(sessionToken!.split(".")[0]!);
    }
  });

  it("never writes plaintext secrets to application logs during errors", async () => {
    const captured: string[] = [];
    const originalError = console.error;
    const originalLog = console.log;
    const originalWarn = console.warn;
    const record = (...args: unknown[]) => captured.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg) ?? String(arg))).join(" "));
    console.error = record;
    console.log = record;
    console.warn = record;
    try {
      await seedEncryptedData();
      const badLogin = await readResponse(
        await loginRoute(apiRequest("/api/auth/login", { headers: testHeaders({ "x-forwarded-for": "203.0.113.95" }), body: { username: "alice", password: "Wrong-Password-2026!" } })),
      );
      expect(badLogin.status).toBe(401);

      const malformed = await readResponse(
        await loginRoute(apiRequest("/api/auth/login", { headers: testHeaders({ "x-forwarded-for": "203.0.113.96" }), rawBody: "{not-json" })),
      );
      expect(malformed.status).toBe(400);
      expect(errorCode(malformed.body)).toBe("BAD_REQUEST");

      const unauthenticated = await syncRoute(apiRequest("/api/vault/sync"));
      expect(unauthenticated.status).toBe(401);
      await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders }));
    } finally {
      console.error = originalError;
      console.log = originalLog;
      console.warn = originalWarn;
    }
    const logText = captured.join("\n");
    for (const marker of [...ALL_SECRET_MARKERS, alice.recoveryKey]) expect(logText).not.toContain(marker);
    expect(logText).not.toContain("Wrong-Password-2026!");
    expect(logText).not.toContain("$argon2");
  });

  it("admin backup encrypts password hashes and 2FA secrets on disk and excludes session tokens", async () => {
    await seedEncryptedData();
    await getDb().insert(twoFactor).values({
      id: randomUUID(),
      secret: TWO_FACTOR_SECRET_MARKER,
      backupCodes: JSON.stringify([TWO_FACTOR_BACKUP_CODE_MARKER]),
      userId: admin.userId,
      verified: true,
    });
    const adminCookie = adminHeaders.get("cookie") ?? "";
    const adminToken = adminCookie.match(/aegis\.session_token=([^;]+)/)?.[1];
    const aliceCookie = aliceHeaders.get("cookie") ?? "";
    const aliceToken = aliceCookie.match(/aegis\.session_token=([^;]+)/)?.[1];
    expect(adminToken).toBeTruthy();
    expect(aliceToken).toBeTruthy();

    const created = await readResponse<{ backup: { name: string } }>(
      await adminBackupCreateRoute(
        apiRequest("/api/admin/backup", {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
      ),
    );
    expect(created.status).toBe(201);
    const name = created.body.backup.name;
    const diskPath = path.join(process.cwd(), "backups", name);

    try {
      // The file on disk is an AES-256-GCM envelope, not readable JSON with hashes or 2FA secrets.
      const diskRaw = await readFile(diskPath, "utf8");
      const diskParsed = JSON.parse(diskRaw) as Record<string, unknown>;
      expect(diskParsed.format).toBe("aegis-vault-backup-encrypted");
      expect(diskParsed.version).toBe(1);
      expect(diskParsed.algorithm).toBe("aes-256-gcm");
      expect(typeof diskParsed.iv).toBe("string");
      expect(typeof diskParsed.authTag).toBe("string");
      expect(typeof diskParsed.ciphertext).toBe("string");
      expect(diskParsed.tables).toBeUndefined();
      for (const secret of [
        "$argon2",
        TWO_FACTOR_SECRET_MARKER,
        TWO_FACTOR_BACKUP_CODE_MARKER,
        "\"tables\"",
        "\"account\"",
        "\"two_factor\"",
        adminToken!,
        aliceToken!,
      ]) {
        expect(diskRaw).not.toContain(secret);
      }

      // A session alone cannot download the decrypted copy: step-up password is required.
      const noPassword = await readResponse(
        await adminBackupDownloadRoute(
          apiRequest(`/api/admin/backup/${name}`, { method: "POST", headers: adminHeaders, body: {} }),
          { params: Promise.resolve({ name }) },
        ),
      );
      expect(noPassword.status).toBe(400);
      const wrongPassword = await readResponse(
        await adminBackupDownloadRoute(
          apiRequest(`/api/admin/backup/${name}`, {
            method: "POST",
            headers: adminHeaders,
            body: { adminPassword: "Wrong-Password-2026!" },
          }),
          { params: Promise.resolve({ name }) },
        ),
      );
      expect(wrongPassword.status).toBe(403);
      expect(errorCode(wrongPassword.body)).toBe("REAUTH_REQUIRED");

      // Download decrypts the file for the administrator and keeps the JSON backup format.
      const download = await adminBackupDownloadRoute(
        apiRequest(`/api/admin/backup/${name}`, {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
        { params: Promise.resolve({ name }) },
      );
      expect(download.status).toBe(200);
      const content = await download.text();
      const parsed = JSON.parse(content) as { tables: Record<string, Array<Record<string, unknown>>> };

      // Sensitive auth tables with ephemeral tokens must not be exported.
      expect(Object.keys(parsed.tables)).not.toContain("session");
      expect(Object.keys(parsed.tables)).not.toContain("verification");
      expect(Object.keys(parsed.tables)).not.toContain("trusted_device_challenge");
      expect(content).not.toContain(adminToken!);
      expect(content).not.toContain(aliceToken!);
      expect(content).not.toContain("session_token");

      // Restore data is complete, including password hashes and 2FA secrets inside the decrypted copy.
      expect(parsed.tables.user?.length).toBeGreaterThanOrEqual(3);
      expect(parsed.tables.vault_item?.length).toBeGreaterThan(0);
      expect(parsed.tables.category?.length).toBeGreaterThan(0);
      expect(parsed.tables.note?.length).toBeGreaterThan(0);
      expect(parsed.tables.two_factor?.[0]?.secret).toBe(TWO_FACTOR_SECRET_MARKER);
      expect(JSON.stringify(parsed.tables.account)).toContain("$argon2");

      // A legacy backup that contains ephemeral login tables restores, but those tables are dropped.
      const legacy = { ...parsed, tables: { ...parsed.tables, session: [{ id: "legacy", token: "LEAKED-TOKEN" }] } };
      const restoredLegacy = await adminBackupRestoreRoute(
        apiRequest("/api/admin/backup/restore", {
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD, backup: legacy },
        }),
      );
      expect(restoredLegacy.status).toBe(200);
      const sessionRows = (await getDb().execute(sql`select id, token from "session"`)) as unknown as Array<{
        id: string;
        token: string;
      }>;
      expect(sessionRows).toHaveLength(0);
      const restoredUsers = (await getDb().execute(sql`select id from "user"`)) as unknown as Array<{ id: string }>;
      expect(restoredUsers.length).toBeGreaterThanOrEqual(3);
    } finally {
      // Cleanup the test backup file so it does not stay in the project folder.
      await unlink(diskPath).catch(() => undefined);
    }
  });

  it("restores an admin backup made by an older version with removed and missing columns", async () => {
    await seedEncryptedData();

    const created = await readResponse<{ backup: { name: string } }>(
      await adminBackupCreateRoute(
        apiRequest("/api/admin/backup", {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
      ),
    );
    expect(created.status).toBe(201);
    const name = created.body.backup.name;
    const diskPath = path.join(process.cwd(), "backups", name);

    try {
      const download = await adminBackupDownloadRoute(
        apiRequest(`/api/admin/backup/${name}`, {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
        { params: Promise.resolve({ name }) },
      );
      expect(download.status).toBe(200);
      const backup = JSON.parse(await download.text()) as {
        createdAt: string;
        tables: Record<string, Array<Record<string, unknown>>>;
      };

      // Simulate an older schema: a column and a table removed since then, and a column added later.
      backup.createdAt = "2026-01-01T00:00:00.000Z";
      for (const rows of Object.values(backup.tables)) {
        for (const row of rows) {
          row.legacy_removed_column = "old-value";
          delete row.crypto_version;
        }
      }
      backup.tables.legacy_removed_table = [{ id: "legacy" }];

      // A missing required column without a default rejects the whole backup before writes.
      const broken = JSON.parse(JSON.stringify(backup)) as typeof backup;
      for (const row of broken.tables.category ?? []) delete row.ciphertext;
      const rejected = await adminBackupRestoreRoute(
        apiRequest("/api/admin/backup/restore", {
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD, backup: broken },
        }),
      );
      expect(rejected.status).toBe(400);
      expect(errorCode((await readResponse(rejected)).body)).toBe("BAD_REQUEST");
      const stillThere = (await getDb().execute(sql`select id from "category"`)) as unknown as Array<{ id: string }>;
      expect(stillThere.length).toBeGreaterThan(0);

      const restored = await adminBackupRestoreRoute(
        apiRequest("/api/admin/backup/restore", {
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD, backup },
        }),
      );
      expect(restored.status).toBe(200);
      const db = getDb();
      const categories = (await db.execute(sql`select crypto_version, parent_id from "category"`)) as unknown as Array<{
        crypto_version: string;
        parent_id: string | null;
      }>;
      expect(categories.length).toBeGreaterThan(0);
      for (const row of categories) {
        expect(row.crypto_version).toBe("v1");
        expect(row.parent_id).toBeNull();
      }
      const users = (await db.execute(sql`select id from "user"`)) as unknown as Array<{ id: string }>;
      expect(users.some((row) => row.id === admin.userId)).toBe(true);
    } finally {
      await unlink(diskPath).catch(() => undefined);
    }
  });

  it("refuses to decrypt admin backups with a wrong or missing key and restores stored encrypted backups", async () => {
    await seedEncryptedData();
    const backupsDir = path.join(process.cwd(), "backups");
    const existing = new Set(await readdir(backupsDir).catch(() => []));
    const createdFiles: string[] = [];
    const originalKeyFile = process.env.BACKUP_ENCRYPTION_KEY_FILE;
    let wrongKeyPath: string | null = null;

    try {
      const created = await readResponse<{ backup: { name: string } }>(
        await adminBackupCreateRoute(
          apiRequest("/api/admin/backup", {
            method: "POST",
            headers: adminHeaders,
            body: { adminPassword: TEST_LOGIN_PASSWORD },
          }),
        ),
      );
      expect(created.status).toBe(201);
      const name = created.body.backup.name;
      createdFiles.push(name);

      // A different key must not decrypt the file (download and restore).
      wrongKeyPath = path.join(tmpdir(), `aegis-vault-wrong-key-${randomUUID()}`);
      await writeFile(wrongKeyPath, `${Buffer.alloc(48, 0x11).toString("base64")}\n`, { mode: 0o600 });
      process.env.BACKUP_ENCRYPTION_KEY_FILE = wrongKeyPath;
      const wrongDownload = await adminBackupDownloadRoute(
        apiRequest(`/api/admin/backup/${name}`, {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
        { params: Promise.resolve({ name }) },
      );
      expect(wrongDownload.status).toBe(400);
      expect(await wrongDownload.text()).not.toContain("$argon2");

      await getRedis().del(`aegis:rl:admin:reauth:${admin.userId}`);
      const wrongRestore = await readResponse(
        await adminBackupRestoreStoredRoute(
          apiRequest(`/api/admin/backup/${name}/restore`, {
            method: "POST",
            headers: adminHeaders,
            body: { adminPassword: TEST_LOGIN_PASSWORD },
          }),
          { params: Promise.resolve({ name }) },
        ),
      );
      expect(wrongRestore.status).toBe(400);

      // A missing key refuses new backups and downloads instead of writing plaintext.
      process.env.BACKUP_ENCRYPTION_KEY_FILE = path.join(tmpdir(), `aegis-vault-missing-key-${randomUUID()}`);
      const missingDownload = await adminBackupDownloadRoute(
        apiRequest(`/api/admin/backup/${name}`, {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
        { params: Promise.resolve({ name }) },
      );
      expect(missingDownload.status).toBe(503);

      await getRedis().del(`aegis:rl:admin:reauth:${admin.userId}`);
      const missingCreate = await adminBackupCreateRoute(
        apiRequest("/api/admin/backup", {
          method: "POST",
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
      );
      expect(missingCreate.status).toBe(503);
      const filesAfterFailedCreate = (await readdir(backupsDir).catch(() => [])).filter(
        (file) => !existing.has(file) && !createdFiles.includes(file),
      );
      expect(filesAfterFailedCreate).toEqual([]);

      // With the correct key, stored restore decrypts the backup and creates an encrypted safety copy.
      process.env.BACKUP_ENCRYPTION_KEY_FILE = originalKeyFile;
      await getRedis().del(`aegis:rl:admin:reauth:${admin.userId}`);
      const restored = await readResponse<{ ok: boolean; safetyBackup: string; rowCount: number }>(
        await adminBackupRestoreStoredRoute(
          apiRequest(`/api/admin/backup/${name}/restore`, {
            method: "POST",
            headers: adminHeaders,
            body: { adminPassword: TEST_LOGIN_PASSWORD },
          }),
          { params: Promise.resolve({ name }) },
        ),
      );
      expect(restored.status).toBe(200);
      expect(restored.body.rowCount).toBeGreaterThan(0);
      expect(restored.body.safetyBackup).toBeTruthy();
      createdFiles.push(restored.body.safetyBackup);
      for (const storedName of [name, restored.body.safetyBackup]) {
        const raw = await readFile(path.join(backupsDir, storedName), "utf8");
        const envelope = JSON.parse(raw) as { format?: unknown; ciphertext?: unknown };
        expect(envelope.format).toBe("aegis-vault-backup-encrypted");
        expect(typeof envelope.ciphertext).toBe("string");
        expect(raw).not.toContain("$argon2");
      }
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY_FILE = originalKeyFile;
      if (wrongKeyPath) await unlink(wrongKeyPath).catch(() => undefined);
      for (const file of createdFiles) {
        await unlink(path.join(backupsDir, file)).catch(() => undefined);
      }
      // Clean any other files created by this test.
      for (const file of await readdir(backupsDir).catch(() => [])) {
        if (!existing.has(file) && !createdFiles.includes(file)) {
          await unlink(path.join(backupsDir, file)).catch(() => undefined);
        }
      }
    }
  });

  it("clears a pending user's data isolation: each user has own vault and no cross-tenant rows", async () => {
    await seedEncryptedData();
    const bobHeaders = (await loginAs("bob", TEST_LOGIN_PASSWORD)).headers;
    const bobSync = await readResponse<{ items: unknown[]; notes: unknown[]; categories: unknown[]; tags: unknown[] }>(
      await syncRoute(apiRequest("/api/vault/sync", { headers: bobHeaders })),
    );
    expect(bobSync.status).toBe(200);
    expect(bobSync.body.items).toEqual([]);
    expect(bobSync.body.notes).toEqual([]);
    expect(bobSync.body.categories).toEqual([]);
    expect(bobSync.body.tags).toEqual([]);

    const rows = await getDb().select({ id: userTable.id, status: userTable.status, role: userTable.role }).from(userTable);
    expect(rows.filter((row) => row.role === "admin").length).toBe(1);
    expect(rows.filter((row) => row.status === "active").length).toBe(3);
  });
});
