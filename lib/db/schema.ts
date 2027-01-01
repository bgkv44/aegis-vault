import { sql } from "drizzle-orm";
import type { CryptoVersion } from "@/lib/types";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ─────────────────────────────────────────────────────────────
// Better Auth core tables (generated with Better Auth CLI, then
// kept in sync with plugins: username, admin, twoFactor, passkey).
// ─────────────────────────────────────────────────────────────

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
  username: text("username").unique(),
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires"),
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
  status: text("status").default("pending"),
  lastLoginAt: timestamp("last_login_at"),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: timestamp("locked_until"),
  },
  (table) => [
    index("two_factor_secret_idx").on(table.secret),
    index("two_factor_user_id_idx").on(table.userId),
  ],
);

export const passkey = pgTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at"),
    aaguid: text("aaguid"),
  },
  (table) => [
    index("passkey_user_id_idx").on(table.userId),
    index("passkey_credential_id_idx").on(table.credentialID),
  ],
);

// ─────────────────────────────────────────────────────────────
// Application enums
// ─────────────────────────────────────────────────────────────

export const invitationPurpose = pgEnum("invitation_purpose", ["activate", "reset"]);
export const favoriteTarget = pgEnum("favorite_target", ["item", "note"]);

// ─────────────────────────────────────────────────────────────
// RBAC mirror, invitations, vault key material
// ─────────────────────────────────────────────────────────────

/**
 * user.role is authoritative for Better Auth's admin plugin. This table is the
 * normalized assignment record and is always written in the same transaction.
 */
export const userRole = pgTable(
  "user_role",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.role] }),
    index("user_role_role_idx").on(table.role),
  ],
);

export const invitation = pgTable(
  "invitation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    purpose: invitationPurpose("purpose").notNull().default("activate"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("invitation_user_id_idx").on(table.userId), index("invitation_expires_at_idx").on(table.expiresAt)],
);

export const vault = pgTable("vault", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  keyVersion: integer("key_version").default(1).notNull(),
  keyVerifier: text("key_verifier"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const vaultKeyEnvelope = pgTable("vault_key_envelope", {
  id: uuid("id").primaryKey().defaultRandom(),
  vaultId: uuid("vault_id")
    .notNull()
    .unique()
    .references(() => vault.id, { onDelete: "cascade" }),
  kdf: text("kdf").notNull(),
  kdfOpsLimit: integer("kdf_ops_limit").notNull(),
  kdfMemLimit: integer("kdf_mem_limit").notNull(),
  kdfParallelism: integer("kdf_parallelism").default(1).notNull(),
  salt: text("salt").notNull(),
  nonce: text("nonce").notNull(),
  ciphertext: text("ciphertext").notNull(),
  cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const recoveryRequestStatus = pgEnum("recovery_request_status", [
  "pending",
  "confirmed",
  "completed",
  "cancelled",
  "expired",
  "failed",
]);

export const vaultRecoveryRequest = pgTable(
  "vault_recovery_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    initiatedBy: text("initiated_by").references(() => user.id, { onDelete: "set null" }),
    status: recoveryRequestStatus("status").default("pending").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("vault_recovery_request_one_active_idx")
      .on(table.userId)
      .where(sql`${table.status} IN ('pending', 'confirmed')`),
    index("vault_recovery_request_user_created_idx").on(table.userId, table.createdAt),
    index("vault_recovery_request_status_expires_idx").on(table.status, table.expiresAt),
  ],
);

export const recoveryKeyMetadata = pgTable("recovery_key_metadata", {
  id: uuid("id").primaryKey().defaultRandom(),
  vaultId: uuid("vault_id")
    .notNull()
    .unique()
    .references(() => vault.id, { onDelete: "cascade" }),
  kdf: text("kdf").notNull(),
  salt: text("salt").notNull(),
  nonce: text("nonce").notNull(),
  ciphertext: text("ciphertext").notNull(),
  cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const trustedDeviceStatus = pgEnum("trusted_device_status", ["active", "disabled", "revoked"]);

export const trustedDevice = pgTable(
  "trusted_device",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(),
    algorithm: text("algorithm").default("ECDSA-P256-SHA256").notNull(),
    name: text("name").notNull(),
    browser: text("browser").notNull(),
    os: text("os").notNull(),
    userAgent: text("user_agent"),
    status: trustedDeviceStatus("status").default("active").notNull(),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).defaultNow().notNull(),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("trusted_device_user_idx").on(table.userId), index("trusted_device_status_idx").on(table.status)],
);

export const trustedDeviceEnvelope = pgTable(
  "trusted_device_envelope",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .unique()
      .references(() => trustedDevice.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    algorithm: text("algorithm").default("AES-256-GCM").notNull(),
    keyVersion: integer("key_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("trusted_device_envelope_user_idx").on(table.userId)],
);

export const trustedDeviceChallenge = pgTable(
  "trusted_device_challenge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => trustedDevice.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    purpose: text("purpose").default("auto_unlock").notNull(),
    origin: text("origin").notNull(),
    challengeHash: text("challenge_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("trusted_device_challenge_device_idx").on(table.deviceId),
    index("trusted_device_challenge_user_idx").on(table.userId),
    index("trusted_device_challenge_expires_idx").on(table.expiresAt),
  ],
);

export const trustedDeviceSession = pgTable(
  "trusted_device_session",
  {
    deviceId: uuid("device_id")
      .notNull()
      .references(() => trustedDevice.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.sessionId] }),
    index("trusted_device_session_session_idx").on(table.sessionId),
    index("trusted_device_session_user_idx").on(table.userId),
  ],
);

// ─────────────────────────────────────────────────────────────
// Encrypted vault data. Every payload is produced in the browser.
// ─────────────────────────────────────────────────────────────

export const category = pgTable(
  "category",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id"),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("category_user_id_idx").on(table.userId), index("category_parent_id_idx").on(table.parentId)],
);

export const tag = pgTable(
  "tag",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("tag_user_id_idx").on(table.userId)],
);

export const vaultItem = pgTable(
  "vault_item",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => category.id, { onDelete: "set null" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("vault_item_user_deleted_idx").on(table.userId, table.deletedAt),
    index("vault_item_user_category_idx").on(table.userId, table.categoryId),
  ],
);

export const itemRevision = pgTable(
  "item_revision",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => vaultItem.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("item_revision_item_created_idx").on(table.itemId, table.createdAt)],
);

export const vaultItemTag = pgTable(
  "vault_item_tag",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => vaultItem.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tag.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.tagId] }), index("vault_item_tag_tag_idx").on(table.tagId)],
);

export const notebook = pgTable(
  "notebook",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("notebook_user_id_idx").on(table.userId)],
);

export const note = pgTable(
  "note",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    notebookId: uuid("notebook_id").references(() => notebook.id, { onDelete: "set null" }),
    ciphertext: text("ciphertext").notNull(),
    nonce: text("nonce").notNull(),
    cryptoVersion: text("crypto_version").$type<CryptoVersion>().default("v1").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("note_user_deleted_idx").on(table.userId, table.deletedAt),
    index("note_notebook_idx").on(table.notebookId),
  ],
);

export const noteTag = pgTable(
  "note_tag",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tag.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.noteId, table.tagId] }), index("note_tag_tag_idx").on(table.tagId)],
);

export const favorite = pgTable(
  "favorite",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetType: favoriteTarget("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("favorite_user_target_idx").on(table.userId, table.targetType, table.targetId),
    index("favorite_user_type_idx").on(table.userId, table.targetType),
  ],
);

// ─────────────────────────────────────────────────────────────
// Audit, security events, policy
// ─────────────────────────────────────────────────────────────

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_log_user_created_idx").on(table.userId, table.createdAt),
    index("audit_log_action_created_idx").on(table.action, table.createdAt),
    index("audit_log_created_idx").on(table.createdAt),
  ],
);

export const securityEvent = pgTable(
  "security_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    severity: text("severity").notNull().default("info"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("security_event_created_idx").on(table.createdAt),
    index("security_event_type_created_idx").on(table.type, table.createdAt),
  ],
);

export const securityPolicy = pgTable(
  "security_policy",
  {
    id: integer("id").primaryKey().default(1),
    vaultAutoLockMinutes: integer("vault_auto_lock_minutes").default(15).notNull(),
    loginMaxAttempts: integer("login_max_attempts").default(5).notNull(),
    loginWindowMinutes: integer("login_window_minutes").default(15).notNull(),
    loginLockMinutes: integer("login_lock_minutes").default(15).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    check("security_policy_singleton", sql`${table.id} = 1`),
    check("security_policy_auto_lock_range", sql`${table.vaultAutoLockMinutes} BETWEEN 1 AND 240`),
    check("security_policy_max_attempts_range", sql`${table.loginMaxAttempts} BETWEEN 3 AND 20`),
    check("security_policy_window_range", sql`${table.loginWindowMinutes} BETWEEN 1 AND 120`),
    check("security_policy_lock_range", sql`${table.loginLockMinutes} BETWEEN 1 AND 240`),
  ],
);
