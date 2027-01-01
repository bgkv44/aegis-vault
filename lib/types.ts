export type UserStatus = "pending" | "active";
export type UserRoleName = "admin" | "user";

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: UserRoleName;
  status: UserStatus;
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
};

export type ItemType =
  | "login"
  | "password"
  | "api_key"
  | "server"
  | "ssh_key"
  | "database"
  | "email"
  | "wifi"
  | "secure_note"
  | "totp"
  | "recovery_codes"
  | "card"
  | "identity"
  | "license"
  | "crypto_wallet"
  | "cloud"
  | "config"
  | "other";

export type CustomFieldType =
  | "text"
  | "secret"
  | "multiline"
  | "number"
  | "url"
  | "email"
  | "phone"
  | "date"
  | "boolean";

export type CustomField = {
  id: string;
  label: string;
  value: string;
  type: CustomFieldType;
  secret: boolean;
  order: number;
};

export type RecoveryCode = {
  id: string;
  value: string;
  used: boolean;
  createdAt: string;
};

export type ItemFieldValue = string | RecoveryCode[];
export type ItemTypeData = Record<string, ItemFieldValue>;

export const ITEM_SCHEMA_VERSION = 2 as const;

export type VaultItemPayload = {
  schemaVersion: typeof ITEM_SCHEMA_VERSION;
  type: ItemType;
  title: string;
  description: string;
  typeSpecificData: ItemTypeData;
  customFields: CustomField[];
};

/** Формат записей до появления реестра типов (плоские поля). */
export type LegacyVaultItemPayload = {
  schemaVersion?: number;
  type?: string;
  title?: string;
  url?: string;
  username?: string;
  password?: string;
  email?: string;
  phone?: string;
  description?: string;
  customFields?: Array<Partial<CustomField>>;
  typeSpecificData?: Record<string, unknown>;
  [key: string]: unknown;
};

export type CategoryPayload = {
  name: string;
  color: string;
  icon: string;
  description: string;
};

export type TagPayload = { name: string };

export type NotebookPayload = {
  name: string;
  color: string;
  description: string;
};

export type NoteType = "text" | "private" | "notebook" | "code" | "config" | "instruction" | "list" | "custom";

export type NotePayload = {
  title: string;
  content: string;
  type: NoteType;
  language: string;
};

export type FavoriteTarget = "item" | "note";
export type CryptoVersion = "v1";

export type EncryptedDTO = {
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
};

export type MasterEnvelopeDTO = EncryptedDTO & {
  kdf: "argon2id13";
  kdfOpsLimit: number;
  kdfMemLimit: number;
  kdfParallelism: number;
  salt: string;
};

export type RecoveryEnvelopeDTO = EncryptedDTO & {
  kdf: "hkdf-sha256";
  salt: string;
};

export type VaultEnvelopesDTO = {
  vaultId: string;
  keyVersion: number;
  keyVerifierInitialized: boolean;
  master: MasterEnvelopeDTO;
  recovery: RecoveryEnvelopeDTO;
  policy: { vaultAutoLockMinutes: number };
};

export type RecoveryRequestStatus = "pending" | "confirmed" | "completed" | "cancelled" | "expired" | "failed";

export type RecoveryRequestDTO = {
  id: string;
  status: RecoveryRequestStatus;
  createdAt: string;
  expiresAt: string;
  confirmedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  initiatedBy: { id: string | null; username: string | null };
  token?: string;
};

export type PendingRecoveryDTO = {
  request: RecoveryRequestDTO | null;
  vaultConfigured: boolean;
  recoveryConfigured: boolean;
};

export type AdminRecoveryStatusDTO = {
  vaultConfigured: boolean;
  recoveryConfigured: boolean;
  activeRequest: RecoveryRequestDTO | null;
  lastCompletedAt: string | null;
  history: RecoveryRequestDTO[];
};

export type TrustedDeviceStatus = "active" | "disabled" | "revoked";

export type DeviceEnvelopeDTO = {
  ciphertext: string;
  nonce: string;
  algorithm: "AES-256-GCM";
  keyVersion: number;
};

export type TrustedDeviceDTO = {
  id: string;
  name: string;
  browser: string;
  os: string;
  algorithm: string;
  status: TrustedDeviceStatus;
  enrolledAt: string;
  lastVerifiedAt: string | null;
  revokedAt: string | null;
};

export type DeviceChallengeDTO = {
  challengeId: string;
  challenge: string;
  expiresAt: string;
  origin: string;
  purpose: "auto_unlock";
  sessionId: string;
};

export type DeviceUnlockDTO = {
  deviceId: string;
  vaultId: string;
  envelope: DeviceEnvelopeDTO;
};

export type TagInputDTO = {
  id: string;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
};

export type ItemDTO = {
  id: string;
  categoryId: string | null;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  tagIds: string[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ItemRevisionDTO = {
  id: string;
  itemId: string;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  createdAt: string;
};

export type CategoryDTO = {
  id: string;
  parentId: string | null;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  createdAt: string;
  updatedAt: string;
};

export type TagDTO = {
  id: string;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  createdAt: string;
};

export type NoteDTO = {
  id: string;
  notebookId: string | null;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  tagIds: string[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NotebookDTO = {
  id: string;
  ciphertext: string;
  nonce: string;
  cryptoVersion: CryptoVersion;
  createdAt: string;
  updatedAt: string;
};

export type FavoriteDTO = {
  targetType: FavoriteTarget;
  targetId: string;
  createdAt: string;
};

export type PolicyDTO = {
  vaultAutoLockMinutes: number;
  loginMaxAttempts: number;
  loginWindowMinutes: number;
  loginLockMinutes: number;
};

export type SyncDTO = {
  items: ItemDTO[];
  categories: CategoryDTO[];
  tags: TagDTO[];
  notes: NoteDTO[];
  notebooks: NotebookDTO[];
  favorites: FavoriteDTO[];
  policy: PolicyDTO;
};

export type AdminUserDTO = {
  id: string;
  username: string;
  role: UserRoleName;
  status: UserStatus;
  banned: boolean;
  banReason: string | null;
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  activeSessions: number;
  passkeyCount: number;
  recoveryConfigured: boolean;
  activeRecovery: RecoveryRequestStatus | null;
};

export type AdminSessionDTO = {
  id: string;
  userId: string;
  username: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
  current: boolean;
};

export type AuditLogDTO = {
  id: string;
  userId: string | null;
  actorId: string | null;
  username: string | null;
  actorUsername: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type SecurityEventDTO = {
  id: string;
  userId: string | null;
  username: string | null;
  type: string;
  severity: string;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};
