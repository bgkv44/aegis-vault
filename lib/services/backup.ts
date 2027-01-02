import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getAdminSql, getSql } from "@/lib/db";
import { Errors } from "@/lib/errors";
import { auditFromRequest } from "@/lib/services/audit";
import { assertAdminPassword } from "@/lib/services/users";
import { APP_VERSION } from "@/lib/version";

export const BACKUP_FORMAT = "aegis-vault-backup" as const;
export const BACKUP_VERSION = 1 as const;
export const ENCRYPTED_BACKUP_FORMAT = "aegis-vault-backup-encrypted" as const;
export const ENCRYPTED_BACKUP_VERSION = 1 as const;

const BACKUP_CIPHER = "aes-256-gcm" as const;
const BACKUP_IV_BYTES = 12;
const BACKUP_TAG_BYTES = 16;
const BACKUP_KEY_INFO = "aegis-vault-backup-encryption-v1";

const TABLE_NAME = /^[a-z0-9_]{1,63}$/;
const BACKUP_FILE = /^aegis-vault-backup-[A-Za-z0-9._-]+\.json$/;
/**
 * Ephemeral bearer secrets and one-time login artifacts are never exported.
 * Restoring a backup clears these tables, so all sessions must sign in again.
 */
const EXCLUDED_TABLES = new Set(["session", "verification", "trusted_device_challenge"]);

function hasExcludedTables(tables: unknown): boolean {
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) return false;
  return Object.keys(tables as Record<string, unknown>).some((name) => EXCLUDED_TABLES.has(name));
}

export type DatabaseBackup = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  appVersion?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
};

export type StoredBackupInfo = {
  name: string;
  createdAt: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
};

function quoteIdent(name: string): string {
  if (!TABLE_NAME.test(name)) throw Errors.badRequest("Недопустимое имя таблицы");
  return `"${name}"`;
}

function backupsDir(): string {
  return path.resolve(process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups"));
}

function backupKeyFilePath(): string {
  return path.resolve(process.env.BACKUP_ENCRYPTION_KEY_FILE ?? path.join("secrets", "backup_key"));
}

function decodeBackupKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) throw Errors.serviceUnavailable("Файл ключа шифрования резервных копий пуст");
  let material: Buffer;
  if (trimmed.length >= 64 && trimmed.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(trimmed)) {
    material = Buffer.from(trimmed, "hex");
  } else {
    const compact = trimmed.replace(/\s+/g, "");
    if (compact.length < 44 || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
      throw Errors.serviceUnavailable("Файл ключа шифрования резервных копий повреждён");
    }
    material = Buffer.from(compact, "base64");
  }
  if (material.length < 32) {
    throw Errors.serviceUnavailable("Ключ шифрования резервных копий слишком короткий");
  }
  return material;
}

/** Loads the separate backup key and derives a fixed 256-bit AES key. Never stored in backups. */
async function loadBackupEncryptionKey(): Promise<Buffer> {
  let raw: string;
  try {
    raw = await readFile(backupKeyFilePath(), "utf8");
  } catch {
    throw Errors.serviceUnavailable("Ключ шифрования резервных копий не найден или недоступен");
  }
  const material = decodeBackupKeyMaterial(raw);
  try {
    return Buffer.from(hkdfSync("sha256", material, Buffer.alloc(0), BACKUP_KEY_INFO, 32));
  } finally {
    material.fill(0);
  }
}

function encryptBackupContent(backup: DatabaseBackup, key: Buffer): string {
  const iv = randomBytes(BACKUP_IV_BYTES);
  const cipher = createCipheriv(BACKUP_CIPHER, key, iv, { authTagLength: BACKUP_TAG_BYTES });
  const plaintext = Buffer.from(JSON.stringify(backup), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const envelope = {
    format: ENCRYPTED_BACKUP_FORMAT,
    version: ENCRYPTED_BACKUP_VERSION,
    algorithm: BACKUP_CIPHER,
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
  return JSON.stringify(envelope, null, 2);
}

function validateDatabaseBackup(value: unknown): DatabaseBackup {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Errors.badRequest("Файл не является корректной резервной копией");
  }
  const parsed = value as Partial<DatabaseBackup>;
  if (
    parsed.format !== BACKUP_FORMAT ||
    parsed.version !== BACKUP_VERSION ||
    !parsed.tables ||
    typeof parsed.tables !== "object" ||
    Array.isArray(parsed.tables)
  ) {
    throw Errors.badRequest("Файл не является корректной резервной копией");
  }
  if (hasExcludedTables(parsed.tables)) {
    // Older backups may contain ephemeral login data. Never restore it: drop these tables,
    // the restore still clears them so no old session or token survives.
    for (const name of EXCLUDED_TABLES) delete parsed.tables[name];
    console.warn("backup.restore_ephemeral_tables_dropped");
  }
  return parsed as DatabaseBackup;
}

async function decryptBackupContent(content: string): Promise<{ backup: DatabaseBackup; plaintext: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw Errors.badRequest("Файл резервной копии повреждён");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Errors.badRequest("Файл не является корректной резервной копией");
  }
  const envelope = parsed as Partial<{
    format: unknown;
    version: unknown;
    algorithm: unknown;
    iv: unknown;
    authTag: unknown;
    ciphertext: unknown;
  }>;
  if (envelope.format === BACKUP_FORMAT) {
    // Legacy plaintext backup: validate it; readStoredBackup re-encrypts it on disk.
    const backup = validateDatabaseBackup(parsed);
    return { backup, plaintext: content };
  }
  if (
    envelope.format !== ENCRYPTED_BACKUP_FORMAT ||
    envelope.version !== ENCRYPTED_BACKUP_VERSION ||
    envelope.algorithm !== BACKUP_CIPHER ||
    typeof envelope.iv !== "string" ||
    typeof envelope.authTag !== "string" ||
    typeof envelope.ciphertext !== "string"
  ) {
    throw Errors.badRequest("Файл не является корректной зашифрованной резервной копией");
  }
  const iv = Buffer.from(envelope.iv, "base64");
  const authTag = Buffer.from(envelope.authTag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  if (iv.length !== BACKUP_IV_BYTES || authTag.length !== BACKUP_TAG_BYTES) {
    throw Errors.badRequest("Файл зашифрованной резервной копии повреждён");
  }
  const key = await loadBackupEncryptionKey();
  let plaintext: string;
  try {
    const decipher = createDecipheriv(BACKUP_CIPHER, key, iv, { authTagLength: BACKUP_TAG_BYTES });
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    plaintext = decrypted.toString("utf8");
  } catch {
    throw Errors.badRequest("Не удалось расшифровать резервную копию: неверный ключ или файл повреждён");
  } finally {
    key.fill(0);
  }
  let backupValue: unknown;
  try {
    backupValue = JSON.parse(plaintext);
  } catch {
    throw Errors.badRequest("Файл резервной копии повреждён");
  }
  return { backup: validateDatabaseBackup(backupValue), plaintext };
}

function assertBackupFileName(name: string): string {
  if (!BACKUP_FILE.test(name) || name.includes("..")) throw Errors.notFound("Резервная копия не найдена");
  return name;
}

async function listPublicTables(): Promise<string[]> {
  const rows = await getSql()<Array<{ tablename: string }>>`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `;
  return rows.map((row) => row.tablename).filter((name) => TABLE_NAME.test(name));
}

type PublicColumn = { name: string; nullable: boolean; hasDefault: boolean };

async function loadPublicTableColumns(): Promise<Map<string, PublicColumn[]>> {
  const rows = await getSql()<Array<{ table_name: string; column_name: string; is_nullable: string; column_default: string | null; is_identity: string }>>`
    select table_name, column_name, is_nullable, column_default, is_identity
    from information_schema.columns
    where table_schema = 'public'
    order by table_name, ordinal_position
  `;
  const map = new Map<string, PublicColumn[]>();
  for (const row of rows) {
    if (!TABLE_NAME.test(row.table_name)) continue;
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

/**
 * Fits rows from an older backup to the current schema: columns removed since then are
 * dropped, columns added later are filled from database defaults. Missing required columns
 * without a default reject the whole backup before any writes.
 */
function normalizeRowsForTable(table: string, rows: unknown, columns: PublicColumn[]): Array<Record<string, unknown>> {
  if (!Array.isArray(rows)) throw Errors.badRequest("Файл не является корректной резервной копией");
  const allowed = new Set(columns.map((column) => column.name));
  const normalized: Array<Record<string, unknown>> = [];
  let keysUsed: string[] | null = null;
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw Errors.badRequest("Файл не является корректной резервной копией");
    }
    const keys = Object.keys(row).filter((key) => allowed.has(key));
    const sorted = [...keys].sort();
    if (keysUsed === null) keysUsed = sorted;
    else if (sorted.length !== keysUsed.length || sorted.some((key, index) => key !== keysUsed![index])) {
      throw Errors.badRequest("Файл не является корректной резервной копией");
    }
    const clean: Record<string, unknown> = {};
    for (const key of keys) clean[key] = (row as Record<string, unknown>)[key];
    normalized.push(clean);
  }
  if (keysUsed) {
    const usedSet = new Set(keysUsed);
    for (const column of columns) {
      if (usedSet.has(column.name)) continue;
      if (!column.nullable && !column.hasDefault) {
        throw Errors.badRequest(`Резервная копия несовместима со схемой базы: не хватает обязательной колонки ${table}.${column.name}`);
      }
    }
  }
  return normalized;
}

/** Logical dump of every table in the public schema. Contains no plaintext secrets. */
export async function createDatabaseBackup(): Promise<DatabaseBackup> {
  const tables = (await listPublicTables()).filter((name) => !EXCLUDED_TABLES.has(name));
  if (tables.length === 0) throw Errors.serviceUnavailable("В базе данных не найдено таблиц");
  const sql = getSql();
  const data: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of tables) {
    const rows = await sql.unsafe<Array<{ data: Array<Record<string, unknown>> }>>(
      `select coalesce(json_agg(t), '[]'::json) as data from ${quoteIdent(table)} t`,
    );
    data[table] = rows[0]?.data ?? [];
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    tables: data,
  };
}

/**
 * Replaces all public tables with the backup content in one transaction.
 * Uses the privileged ADMIN_DATABASE_URL role because session_replication_role and TRUNCATE
 * are not available to the normal restricted application role.
 */
/** Tables that no longer exist in the current database are skipped, so backups from other versions restore. */
function skipUnknownBackupTables(backup: DatabaseBackup, currentTables: string[]): void {
  const known = new Set(currentTables);
  for (const name of Object.keys(backup.tables)) {
    if (!known.has(name)) {
      console.warn("backup.restore_unknown_table_skipped", name);
      delete backup.tables[name];
    }
  }
}

export async function applyDatabaseBackup(backup: DatabaseBackup): Promise<{ restoredTables: string[]; rowCount: number }> {
  validateDatabaseBackup(backup);
  const currentTables = await listPublicTables();
  skipUnknownBackupTables(backup, currentTables);
  const columnsByTable = await loadPublicTableColumns();
  const normalized: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of currentTables) {
    normalized[table] = normalizeRowsForTable(table, backup.tables[table] ?? [], columnsByTable.get(table) ?? []);
  }

  const sql = getAdminSql();
  let rowCount = 0;
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe("set local session_replication_role = replica");
      await tx.unsafe(`truncate table ${currentTables.map(quoteIdent).join(", ")} restart identity cascade`);
      for (const table of currentTables) {
        const rows = normalized[table] ?? [];
        if (rows.length === 0) continue;
        const quoted = quoteIdent(table);
        const columnList = Object.keys(rows[0]!).map(quoteIdent).join(", ");
        if (!columnList) continue;
        await tx.unsafe(
          `insert into ${quoted} (${columnList}) select ${columnList} from jsonb_populate_recordset(null::${quoted}, $1::text::jsonb)`,
          [JSON.stringify(rows)],
        );
        rowCount += rows.length;
      }
      await tx.unsafe("set local session_replication_role = origin");
    });
  } catch (error) {
    console.error("backup.restore_failed", error instanceof Error ? error.name : "unknown");
    throw Errors.badRequest("Не удалось восстановить базу данных: проверьте формат копии и совместимость схемы");
  }

  return { restoredTables: currentTables, rowCount };
}

export async function restoreDatabaseBackup(params: {
  adminPassword: string;
  actorId: string;
  backup: DatabaseBackup;
  headers: Headers;
}): Promise<{ restoredTables: string[]; rowCount: number; safetyBackup: string }> {
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  // Reject an invalid backup before writing the safety copy.
  validateDatabaseBackup(params.backup);
  skipUnknownBackupTables(params.backup, await listPublicTables());
  // Safety copy of the current database so the restore can be undone.
  const safety = await storeDatabaseBackup();
  const result = await applyDatabaseBackup(params.backup);

  await auditFromRequest(params.headers, {
    userId: params.actorId,
    actorId: params.actorId,
    action: "admin.database_restored",
    entityType: "database",
    metadata: { count: result.rowCount, safetyBackup: safety.name },
  });

  return { ...result, safetyBackup: safety.name };
}

// ─────────────────────────────────────────────────────────────
// Server-side stored backups (files in BACKUP_DIR, default ./backups)
// ─────────────────────────────────────────────────────────────

/** Creates a backup and stores it encrypted on the server with the separate backup key. */
export async function storeDatabaseBackup(): Promise<StoredBackupInfo> {
  const key = await loadBackupEncryptionKey();
  const backup = await createDatabaseBackup();
  const dir = backupsDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stamp = backup.createdAt.replace(/[:.]/g, "-");
  const name = `aegis-vault-backup-${stamp}-${randomBytes(4).toString("hex")}.json`;
  let content: string;
  try {
    content = encryptBackupContent(backup, key);
  } finally {
    key.fill(0);
  }
  await writeFile(path.join(dir, name), content, { mode: 0o600 });
  return {
    name,
    createdAt: backup.createdAt,
    sizeBytes: Buffer.byteLength(content, "utf8"),
    tableCount: Object.keys(backup.tables).length,
    rowCount: Object.values(backup.tables).reduce((sum, rows) => sum + rows.length, 0),
  };
}

async function readStoredBackupFile(
  filePath: string,
): Promise<{ backup: DatabaseBackup; plaintext: string; content: string }> {
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch {
    throw Errors.notFound("Резервная копия не найдена");
  }
  const decrypted = await decryptBackupContent(content);
  return { backup: decrypted.backup, plaintext: decrypted.plaintext, content };
}

async function encryptLegacyStoredFile(
  filePath: string,
  backup: DatabaseBackup,
  content: string,
): Promise<void> {
  if ((JSON.parse(content) as { format?: unknown }).format !== BACKUP_FORMAT) return;
  // Legacy plaintext backups get re-encrypted on disk as soon as they are read.
  const key = await loadBackupEncryptionKey();
  try {
    await writeFile(filePath, encryptBackupContent(backup, key), { mode: 0o600 });
  } finally {
    key.fill(0);
  }
}

export async function listStoredBackups(): Promise<StoredBackupInfo[]> {
  const dir = backupsDir();
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((name) => BACKUP_FILE.test(name));
  } catch {
    return [];
  }
  const items: StoredBackupInfo[] = [];
  for (const name of names) {
    try {
      const filePath = path.join(dir, name);
      const info = await stat(filePath);
      if (!info.isFile()) continue;
      const { backup, content } = await readStoredBackupFile(filePath);
      await encryptLegacyStoredFile(filePath, backup, content);
      items.push({
        name,
        createdAt: backup.createdAt,
        sizeBytes: info.size,
        tableCount: Object.keys(backup.tables).length,
        rowCount: Object.values(backup.tables).reduce(
          (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
          0,
        ),
      });
    } catch {
      // Skip corrupted or undecryptable files.
    }
  }
  return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function readStoredBackup(name: string): Promise<{ backup: DatabaseBackup; content: string }> {
  const fileName = assertBackupFileName(name);
  const filePath = path.join(backupsDir(), fileName);
  const { backup, plaintext, content } = await readStoredBackupFile(filePath);
  await encryptLegacyStoredFile(filePath, backup, content);
  return { backup, content: plaintext };
}

export async function restoreStoredBackup(params: {
  name: string;
  adminPassword: string;
  actorId: string;
  headers: Headers;
}): Promise<{ restoredTables: string[]; rowCount: number; name: string; safetyBackup: string }> {
  const fileName = assertBackupFileName(params.name);
  await assertAdminPassword(params.adminPassword, params.headers, params.actorId);
  const { backup } = await readStoredBackup(fileName);
  // Safety copy of the current database so the restore can be undone.
  const safety = await storeDatabaseBackup();
  const result = await applyDatabaseBackup(backup);
  await auditFromRequest(params.headers, {
    userId: params.actorId,
    actorId: params.actorId,
    action: "admin.database_restored",
    entityType: "database",
    metadata: { count: result.rowCount, safetyBackup: safety.name },
  });
  return { ...result, name: fileName, safetyBackup: safety.name };
}
