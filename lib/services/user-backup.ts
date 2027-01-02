import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getSql } from "@/lib/db";
import { Errors } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { auditFromRequest, recordSecurityEvent } from "@/lib/services/audit";
import { verifySessionPassword } from "@/lib/services/users";

export const USER_BACKUP_FORMAT = "aegis-vault-user-backup" as const;
export const USER_BACKUP_VERSION = 1 as const;

/** Tables that belong to a single user's vault content. Auth, keys, sessions and devices are never included. */
const OWNED_TABLES = ["category", "tag", "notebook", "vault_item", "note", "item_revision", "favorite"] as const;
const JOIN_TABLES = ["note_tag", "vault_item_tag"] as const;
/** Insert order respects foreign keys. */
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
const USER_TABLES = new Set<string>(INSERT_ORDER);

const TABLE_NAME = /^[a-z0-9_]{1,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const USER_BACKUP_FILE = /^aegis-vault-user-backup-[A-Za-z0-9._-]+\.json$/;
const MAX_ROWS = 100_000;

export type UserDatabaseBackup = {
  format: typeof USER_BACKUP_FORMAT;
  version: typeof USER_BACKUP_VERSION;
  ownerId: string;
  createdAt: string;
  appVersion?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
};

export type UserStoredBackupInfo = {
  name: string;
  createdAt: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
};

type BackupRow = Record<string, unknown>;

function backupsDir(): string {
  return path.resolve(process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups"));
}

function userDir(userId: string): string {
  if (!USER_ID.test(userId)) throw Errors.badRequest("Недопустимый идентификатор пользователя");
  return path.join(backupsDir(), "users", userId);
}

function assertBackupFileName(name: string): string {
  if (!USER_BACKUP_FILE.test(name) || name.includes("..")) throw Errors.notFound("Резервная копия не найдена");
  return name;
}

function badBackup(): never {
  throw Errors.badRequest("Копия содержит данные другого пользователя или повреждена");
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

type TableColumn = { name: string; nullable: boolean; hasDefault: boolean };

async function loadTableColumns(): Promise<Map<string, TableColumn[]>> {
  const rows = await getSql()<
    Array<{ table_name: string; column_name: string; is_nullable: string; column_default: string | null; is_identity: string }>
  >`
    select table_name, column_name, is_nullable, column_default, is_identity
    from information_schema.columns
    where table_schema = 'public' and table_name in ('category','tag','notebook','vault_item','note','item_revision','favorite','note_tag','vault_item_tag')
    order by table_name, ordinal_position
  `;
  const map = new Map<string, TableColumn[]>();
  for (const row of rows) {
    const list = map.get(row.table_name) ?? [];
    list.push({
      name: row.column_name,
      nullable: row.is_nullable === 'YES',
      hasDefault: row.column_default !== null || row.is_identity === 'YES',
    });
    map.set(row.table_name, list);
  }
  return map;
}

/** Logical snapshot of one user's vault content. No hashes, keys, sessions or other secrets. */
export async function createUserBackup(userId: string): Promise<UserDatabaseBackup> {
  if (!USER_ID.test(userId)) throw Errors.badRequest("Недопустимый идентификатор пользователя");
  const sql = getSql();
  const tables: Record<string, BackupRow[]> = {};
  await sql.begin(async (tx) => {
    await tx.unsafe("set transaction isolation level repeatable read");
    for (const table of OWNED_TABLES) {
      const rows = await tx.unsafe<Array<{ data: BackupRow[] }>>(
        `select coalesce(json_agg(t), '[]'::json) as data from "${table}" t where t."user_id" = $1`,
        [userId],
      );
      tables[table] = rows[0]?.data ?? [];
    }
    const noteTags = await tx.unsafe<Array<{ data: BackupRow[] }>>(
      `select coalesce(json_agg(t), '[]'::json) as data
       from "note_tag" t
       join "note" n on n.id = t."note_id"
       join "tag" g on g.id = t."tag_id"
       where n."user_id" = $1 and g."user_id" = $1`,
      [userId],
    );
    tables.note_tag = noteTags[0]?.data ?? [];
    const itemTags = await tx.unsafe<Array<{ data: BackupRow[] }>>(
      `select coalesce(json_agg(t), '[]'::json) as data
       from "vault_item_tag" t
       join "vault_item" i on i.id = t."item_id"
       join "tag" g on g.id = t."tag_id"
       where i."user_id" = $1 and g."user_id" = $1`,
      [userId],
    );
    tables.vault_item_tag = itemTags[0]?.data ?? [];
  });
  return {
    format: USER_BACKUP_FORMAT,
    version: USER_BACKUP_VERSION,
    ownerId: userId,
    createdAt: new Date().toISOString(),
    appVersion: process.env.npm_package_version ?? "1.0.0",
    tables,
  };
}

/**
 * Strict validation: every table must be a user-content table and every reference must resolve
 * inside the same backup. A backup made in another account or database is imported into the
 * current account: its rows get the current user id (and new row ids when the owner differs).
 * Columns that no longer exist in the current schema are dropped, and columns added since the
 * backup was made are filled from database defaults. Any violation rejects the whole restore
 * before writes.
 */
export async function validateUserBackup(userId: string, backup: UserDatabaseBackup): Promise<{
  rowCount: number;
  tables: Record<string, BackupRow[]>;
  rebind: boolean;
}> {
  const rebind = backup.ownerId !== userId;
  const columns = await loadTableColumns();
  const tables: Record<string, BackupRow[]> = {};
  const source = backup.tables;
  if (!source || typeof source !== "object" || Array.isArray(source)) badBackup();

  let totalRows = 0;
  for (const name of Object.keys(source)) {
    if (!USER_TABLES.has(name) || !TABLE_NAME.test(name)) badBackup();
    const rows = source[name];
    if (!Array.isArray(rows)) badBackup();
    const expected = columns.get(name);
    if (!expected || expected.length === 0) badBackup();
    const expectedSet = new Set(expected.map((column) => column.name));
    const owned = (OWNED_TABLES as readonly string[]).includes(name);
    const normalized: BackupRow[] = [];
    let keysUsed: string[] | null = null;
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) badBackup();
      const keys = Object.keys(row).filter((key) => expectedSet.has(key));
      const sorted = [...keys].sort();
      if (keysUsed === null) keysUsed = sorted;
      else if (sorted.length !== keysUsed.length || sorted.some((key, index) => key !== keysUsed![index])) {
        badBackup();
      }
      if (owned && row.user_id !== undefined && row.user_id !== null && typeof row.user_id !== "string") {
        badBackup();
      }
      const clean: BackupRow = {};
      for (const key of keys) clean[key] = row[key];
      if (owned) clean.user_id = userId;
      normalized.push(clean);
    }
    if (keysUsed) {
      const usedSet = new Set(keysUsed);
      for (const column of expected) {
        if (usedSet.has(column.name)) continue;
        if (owned && column.name === "user_id") continue;
        if (!column.nullable && !column.hasDefault) badBackup();
      }
    }
    totalRows += rows.length;
    if (totalRows > MAX_ROWS) throw Errors.payloadTooLarge();
    tables[name] = normalized;
  }

  // Every user-content table is always present in backups; absent tables mean empty.
  for (const name of INSERT_ORDER) {
    if (!tables[name]) tables[name] = [];
  }

  const idSet = (name: string): Set<string> => {
    const ids = new Set<string>();
    for (const row of tables[name] ?? []) {
      const id = asString(row.id);
      if (!id || !UUID.test(id) || ids.has(id)) badBackup();
      ids.add(id);
    }
    return ids;
  };
  const nullableRef = (value: unknown, allowed: Set<string>): void => {
    if (value === null || value === undefined) return;
    const id = asString(value);
    if (!id || !allowed.has(id)) badBackup();
  };
  const pairSet = (name: string, left: string, right: string, leftIds: Set<string>, rightIds: Set<string>): void => {
    const seen = new Set<string>();
    for (const row of tables[name] ?? []) {
      const a = asString(row[left]);
      const b = asString(row[right]);
      if (!a || !b || !leftIds.has(a) || !rightIds.has(b)) badBackup();
      const key = `${a}:${b}`;
      if (seen.has(key)) badBackup();
      seen.add(key);
    }
  };

  const categoryIds = idSet("category");
  const tagIds = idSet("tag");
  const notebookIds = idSet("notebook");
  const itemIds = idSet("vault_item");
  const noteIds = idSet("note");
  idSet("item_revision");
  idSet("favorite");

  for (const row of tables.category ?? []) {
    nullableRef(row.parent_id, categoryIds);
    if (row.parent_id === row.id) badBackup();
  }
  for (const row of tables.vault_item ?? []) nullableRef(row.category_id, categoryIds);
  for (const row of tables.note ?? []) nullableRef(row.notebook_id, notebookIds);
  for (const row of tables.item_revision ?? []) {
    const itemId = asString(row.item_id);
    if (!itemId || !itemIds.has(itemId)) badBackup();
  }
  for (const row of tables.favorite ?? []) {
    const type = row.target_type;
    const targetId = asString(row.target_id);
    if (!targetId) badBackup();
    if (type === "item") {
      if (!itemIds.has(targetId)) badBackup();
    } else if (type === "note") {
      if (!noteIds.has(targetId)) badBackup();
    } else {
      badBackup();
    }
  }
  pairSet("note_tag", "note_id", "tag_id", noteIds, tagIds);
  pairSet("vault_item_tag", "item_id", "tag_id", itemIds, tagIds);

  return { rowCount: totalRows, tables, rebind };
}

/** Gives imported rows new ids so they can never collide with rows of another user in this database. */
function remapBackupIds(tables: Record<string, BackupRow[]>): void {
  const map = new Map<string, string>();
  for (const table of ["category", "tag", "notebook", "vault_item", "note", "item_revision", "favorite"]) {
    for (const row of tables[table] ?? []) {
      const id = asString(row.id);
      if (id) map.set(id, randomUUID());
    }
  }
  const swap = (value: unknown): unknown => (typeof value === "string" && map.has(value) ? map.get(value)! : value);
  for (const row of tables.category ?? []) {
    row.id = swap(row.id);
    row.parent_id = swap(row.parent_id);
  }
  for (const row of tables.tag ?? []) row.id = swap(row.id);
  for (const row of tables.notebook ?? []) row.id = swap(row.id);
  for (const row of tables.vault_item ?? []) {
    row.id = swap(row.id);
    row.category_id = swap(row.category_id);
  }
  for (const row of tables.note ?? []) {
    row.id = swap(row.id);
    row.notebook_id = swap(row.notebook_id);
  }
  for (const row of tables.item_revision ?? []) {
    row.id = swap(row.id);
    row.item_id = swap(row.item_id);
  }
  for (const row of tables.favorite ?? []) {
    row.id = swap(row.id);
    row.target_id = swap(row.target_id);
  }
  for (const row of tables.note_tag ?? []) {
    row.note_id = swap(row.note_id);
    row.tag_id = swap(row.tag_id);
  }
  for (const row of tables.vault_item_tag ?? []) {
    row.item_id = swap(row.item_id);
    row.tag_id = swap(row.tag_id);
  }
}

/** Replaces only this user's vault content inside one transaction. Other users are never touched. */
export async function applyUserBackup(
  userId: string,
  validated: { rowCount: number; tables: Record<string, BackupRow[]>; rebind: boolean },
): Promise<{ restoredTables: string[]; rowCount: number }> {
  if (validated.rebind) remapBackupIds(validated.tables);
  const sql = getSql();
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [`user-backup:${userId}`]);
      // Delete only join rows where both sides belong to this user.
      await tx.unsafe(
        `delete from "vault_item_tag" t using "vault_item" i, "tag" g
         where t."item_id" = i.id and t."tag_id" = g.id and i."user_id" = $1 and g."user_id" = $1`,
        [userId],
      );
      await tx.unsafe(
        `delete from "note_tag" t using "note" n, "tag" g
         where t."note_id" = n.id and t."tag_id" = g.id and n."user_id" = $1 and g."user_id" = $1`,
        [userId],
      );
      for (const table of ["item_revision", "favorite", "vault_item", "note", "notebook", "tag", "category"]) {
        await tx.unsafe(`delete from "${table}" where "user_id" = $1`, [userId]);
      }
      for (const table of INSERT_ORDER) {
        const rows = validated.tables[table] ?? [];
        if (rows.length === 0) continue;
        const columnList = Object.keys(rows[0]!)
          .map((column) => `"${column}"`)
          .join(", ");
        if (!columnList) continue;
        await tx.unsafe(
          `insert into "${table}" (${columnList}) select ${columnList} from jsonb_populate_recordset(null::"${table}", $1::text::jsonb)`,
          [JSON.stringify(rows)],
        );
      }
    });
  } catch (error) {
    console.error("user_backup.restore_failed", error instanceof Error ? error.name : "unknown");
    throw Errors.badRequest("Не удалось восстановить копию: данные повреждены или несовместимы");
  }
  return { restoredTables: [...INSERT_ORDER], rowCount: validated.rowCount };
}

/** Step-up check with the user's own login password; rate-limited and audit-friendly. */
export async function assertUserBackupPassword(userId: string, password: string, headers: Headers): Promise<void> {
  const rate = await consumeRateLimit(`backup:reauth:${userId}`, 5, 300);
  if (rate.unavailable) throw Errors.serviceUnavailable("Сервис подтверждения недоступен");
  if (!rate.allowed) throw Errors.rateLimited(rate.retryAfter || 300);
  const ok = await verifySessionPassword(password, headers);
  if (!ok) {
    const meta = getRequestMeta(headers);
    await recordSecurityEvent({
      userId,
      type: "user.reauth_failed",
      severity: "warning",
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { scope: "backup" },
    });
    throw Errors.reauthRequired();
  }
}

// ─────────────────────────────────────────────────────────────
// Server-side stored user backups: BACKUP_DIR/users/<userId>/...
// ─────────────────────────────────────────────────────────────

export async function storeUserBackup(userId: string): Promise<UserStoredBackupInfo> {
  const backup = await createUserBackup(userId);
  const dir = userDir(userId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stamp = backup.createdAt.replace(/[:.]/g, "-");
  const name = `aegis-vault-user-backup-${stamp}-${randomBytes(4).toString("hex")}.json`;
  const content = JSON.stringify(backup, null, 2);
  await writeFile(path.join(dir, name), content, { mode: 0o600 });
  return {
    name,
    createdAt: backup.createdAt,
    sizeBytes: Buffer.byteLength(content, "utf8"),
    tableCount: Object.keys(backup.tables).length,
    rowCount: Object.values(backup.tables).reduce((sum, rows) => sum + rows.length, 0),
  };
}

export async function listUserBackups(userId: string): Promise<UserStoredBackupInfo[]> {
  const dir = userDir(userId);
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((name) => USER_BACKUP_FILE.test(name));
  } catch {
    return [];
  }
  const items: UserStoredBackupInfo[] = [];
  for (const name of names) {
    try {
      const filePath = path.join(dir, name);
      const info = await stat(filePath);
      if (!info.isFile()) continue;
      const parsed = JSON.parse(await readFile(filePath, "utf8")) as Partial<UserDatabaseBackup>;
      const tables = parsed.tables && typeof parsed.tables === "object" ? parsed.tables : {};
      items.push({
        name,
        createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : info.mtime.toISOString(),
        sizeBytes: info.size,
        tableCount: Object.keys(tables).length,
        rowCount: Object.values(tables).reduce(
          (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
          0,
        ),
      });
    } catch {
      // Skip corrupted or unreadable files.
    }
  }
  return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function readUserBackup(userId: string, name: string): Promise<{ backup: UserDatabaseBackup; content: string }> {
  const fileName = assertBackupFileName(name);
  const filePath = path.join(userDir(userId), fileName);
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch {
    throw Errors.notFound("Резервная копия не найдена");
  }
  let parsed: Partial<UserDatabaseBackup>;
  try {
    parsed = JSON.parse(content) as Partial<UserDatabaseBackup>;
  } catch {
    throw Errors.badRequest("Файл резервной копии повреждён");
  }
  if (
    parsed.format !== USER_BACKUP_FORMAT ||
    parsed.version !== USER_BACKUP_VERSION ||
    typeof parsed.ownerId !== "string" ||
    !parsed.tables ||
    typeof parsed.tables !== "object" ||
    Array.isArray(parsed.tables)
  ) {
    throw Errors.badRequest("Файл не является корректной резервной копией");
  }
  return { backup: parsed as UserDatabaseBackup, content };
}

async function restoreValidated(params: {
  userId: string;
  backup: UserDatabaseBackup;
  sourceName: string;
  headers: Headers;
  loginPassword: string;
}): Promise<{ restoredTables: string[]; rowCount: number; safetyBackup: string; source: string }> {
  await assertUserBackupPassword(params.userId, params.loginPassword, params.headers);
  const validated = await validateUserBackup(params.userId, params.backup);
  // Safety copy of the user's current content so the restore can be undone.
  const safety = await storeUserBackup(params.userId);
  const result = await applyUserBackup(params.userId, validated);
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "user.backup_restored",
    entityType: "vault",
    metadata: { count: result.rowCount, source: params.sourceName, safetyBackup: safety.name },
  });
  return { ...result, safetyBackup: safety.name, source: params.sourceName };
}

export async function restoreStoredUserBackup(params: {
  userId: string;
  name: string;
  loginPassword: string;
  headers: Headers;
}): Promise<{ restoredTables: string[]; rowCount: number; safetyBackup: string; source: string; name: string }> {
  const fileName = assertBackupFileName(params.name);
  const { backup } = await readUserBackup(params.userId, fileName);
  const result = await restoreValidated({
    userId: params.userId,
    backup,
    sourceName: fileName,
    headers: params.headers,
    loginPassword: params.loginPassword,
  });
  return { ...result, name: fileName };
}

export async function restoreUploadedUserBackup(params: {
  userId: string;
  backup: UserDatabaseBackup;
  sourceName: string;
  loginPassword: string;
  headers: Headers;
}): Promise<{ restoredTables: string[]; rowCount: number; safetyBackup: string; source: string }> {
  return restoreValidated({
    userId: params.userId,
    backup: params.backup,
    sourceName: params.sourceName,
    headers: params.headers,
    loginPassword: params.loginPassword,
  });
}

/** Administrator restores a user backup into a chosen account after admin re-authentication. */
export async function adminRestoreUploadedUserBackup(params: {
  userId: string;
  actorId: string;
  backup: UserDatabaseBackup;
  headers: Headers;
}): Promise<{ restoredTables: string[]; rowCount: number; safetyBackup: string; source: string }> {
  const found = await getSql()<Array<{ id: string }>>`select id from "user" where id = ${params.userId} limit 1`;
  if (found.length === 0) throw Errors.notFound("Пользователь не найден");
  const validated = await validateUserBackup(params.userId, params.backup);
  const safety = await storeUserBackup(params.userId);
  const result = await applyUserBackup(params.userId, validated);
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.actorId,
    action: "user.backup_restored",
    entityType: "vault",
    metadata: { count: result.rowCount, source: "admin-uploaded", safetyBackup: safety.name },
  });
  return { ...result, safetyBackup: safety.name, source: "admin-uploaded" };
}

export async function recordUserBackupCreated(params: {
  userId: string;
  backup: UserStoredBackupInfo;
  headers: Headers;
}): Promise<void> {
  await auditFromRequest(params.headers, {
    userId: params.userId,
    actorId: params.userId,
    action: "user.backup_created",
    entityType: "vault",
    metadata: { count: params.backup.rowCount, name: params.backup.name },
  });
}
