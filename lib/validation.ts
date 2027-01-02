import { z } from "zod";
import {
  ARGON2_MAX_MEM,
  ARGON2_MAX_OPS,
  ARGON2_MIN_MEM,
  ARGON2_MIN_OPS,
  ARGON2_PARALLELISM,
  MAX_LOGIN_PASSWORD_LENGTH,
  MIN_LOGIN_PASSWORD_LENGTH,
  CRYPTO_VERSION,
} from "@/lib/crypto/constants";

export const uuidSchema = z.string().uuid();

const base64Schema = z
  .string()
  .min(1)
  .max(1_500_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid base64");

const nonceSchema = z
  .string()
  .min(32)
  .max(32)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid nonce");

export const encryptedBlobSchema = z
  .object({
    ciphertext: base64Schema,
    nonce: nonceSchema,
    cryptoVersion: z.literal(CRYPTO_VERSION),
  })
  .strict();

export const masterEnvelopeSchema = z
  .object({
    ciphertext: base64Schema,
    nonce: nonceSchema,
    cryptoVersion: z.literal(CRYPTO_VERSION),
    kdf: z.literal("argon2id13"),
    kdfOpsLimit: z.number().int().min(ARGON2_MIN_OPS).max(ARGON2_MAX_OPS),
    kdfMemLimit: z.number().int().min(ARGON2_MIN_MEM).max(ARGON2_MAX_MEM),
    kdfParallelism: z.number().int().refine((value) => value === ARGON2_PARALLELISM, "Unsupported Argon2 parallelism"),
    salt: z
      .string()
      .min(24)
      .max(24)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid salt"),
  })
  .strict();

export const recoveryEnvelopeSchema = z
  .object({
    ciphertext: base64Schema,
    nonce: nonceSchema,
    cryptoVersion: z.literal(CRYPTO_VERSION),
    kdf: z.literal("hkdf-sha256"),
    salt: z
      .string()
      .min(44)
      .max(44)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Invalid salt"),
  })
  .strict();

const devicePublicKeySchema = z
  .string()
  .min(80)
  .max(300)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid device public key");

const deviceNameSchema = z.string().trim().min(1, "Device name is required").max(60);

export const deviceEnvelopeSchema = z
  .object({
    ciphertext: z.string().regex(/^[A-Za-z0-9+/]{64}$/, "Invalid device envelope ciphertext"),
    nonce: z.string().regex(/^[A-Za-z0-9+/]{16}$/, "Invalid device envelope nonce"),
    algorithm: z.literal("AES-256-GCM"),
    keyVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict();

export const trustedDeviceEnrollmentSchema = z
  .object({
    deviceId: uuidSchema,
    name: deviceNameSchema.optional(),
    publicKey: devicePublicKeySchema,
    algorithm: z.literal("ECDSA-P256-SHA256"),
    envelope: deviceEnvelopeSchema,
  })
  .strict();

export const deviceRenameSchema = z.object({ name: deviceNameSchema }).strict();

export const deviceChallengeRequestSchema = z.object({ purpose: z.literal("auto_unlock") }).strict();

export const deviceChallengeVerifySchema = z
  .object({
    challengeId: uuidSchema,
    challenge: z.string().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/, "Invalid challenge"),
    signature: z.string().min(80).max(200).regex(/^[A-Za-z0-9_-]+$/, "Invalid signature"),
  })
  .strict();

export const tagInputSchema = z
  .object({
    id: uuidSchema,
    ciphertext: base64Schema,
    nonce: nonceSchema,
    cryptoVersion: z.literal(CRYPTO_VERSION),
  })
  .strict();

const tagsArraySchema = z.array(tagInputSchema).max(40);

export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[a-zA-Z0-9._-]+$/, "Use 3–32 letters, digits, dots, dashes or underscores")
  .transform((value) => value.toLowerCase());

export const loginPasswordSchema = z
  .string()
  .min(MIN_LOGIN_PASSWORD_LENGTH, `At least ${MIN_LOGIN_PASSWORD_LENGTH} characters`)
  .max(MAX_LOGIN_PASSWORD_LENGTH);

export const loginSchema = z
  .object({
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(256),
  })
  .strict();

export const createItemSchema = z
  .object({
    id: uuidSchema,
    categoryId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema,
    tags: tagsArraySchema.default([]),
  })
  .strict();

export const updateItemSchema = z
  .object({
    categoryId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema.optional(),
    tags: tagsArraySchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.categoryId !== undefined || value.payload !== undefined || value.tags !== undefined,
    { message: "No changes supplied" },
  );

export const createCategorySchema = z
  .object({
    id: uuidSchema,
    parentId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema,
  })
  .strict();

export const updateCategorySchema = z
  .object({
    parentId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema,
  })
  .strict();

export const createNotebookSchema = z
  .object({
    id: uuidSchema,
    payload: encryptedBlobSchema,
  })
  .strict();

export const updateNotebookSchema = z
  .object({
    payload: encryptedBlobSchema,
  })
  .strict();

export const createNoteSchema = z
  .object({
    id: uuidSchema,
    notebookId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema,
    tags: tagsArraySchema.default([]),
  })
  .strict();

export const updateNoteSchema = z
  .object({
    notebookId: uuidSchema.nullable().optional(),
    payload: encryptedBlobSchema.optional(),
    tags: tagsArraySchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.notebookId !== undefined || value.payload !== undefined || value.tags !== undefined,
    { message: "No changes supplied" },
  );

export const favoriteSchema = z
  .object({
    targetType: z.enum(["item", "note"]),
    targetId: uuidSchema,
  })
  .strict();

export const keyVerifierSchema = z
  .string()
  .length(44)
  .regex(/^[A-Za-z0-9+/]{43}=$/, "Invalid key verifier");

export const activateAccountSchema = z
  .object({
    token: z.string().min(32).max(200),
    loginPassword: loginPasswordSchema,
    vaultId: uuidSchema,
    masterEnvelope: masterEnvelopeSchema,
    recoveryEnvelope: recoveryEnvelopeSchema,
    keyVerifier: keyVerifierSchema,
    trustedDevice: trustedDeviceEnrollmentSchema.optional(),
    defaultCategories: z
      .array(z.object({ id: uuidSchema, payload: encryptedBlobSchema }).strict())
      .max(20)
      .default([]),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().min(32).max(200),
    loginPassword: loginPasswordSchema,
  })
  .strict();

export const initializeKeyVerifierSchema = z
  .object({
    keyVerifier: keyVerifierSchema,
  })
  .strict();

export const updateMasterEnvelopeSchema = z
  .object({
    masterEnvelope: masterEnvelopeSchema,
    loginPassword: z.string().min(1).max(256),
    keyVerifier: keyVerifierSchema,
  })
  .strict();
export const updateRecoveryEnvelopeSchema = z
  .object({
    recoveryEnvelope: recoveryEnvelopeSchema,
    loginPassword: z.string().min(1).max(256),
    keyVerifier: keyVerifierSchema,
  })
  .strict();

export const recoveryConfirmSchema = z
  .object({
    token: z.string().min(32).max(200).regex(/^[A-Za-z0-9_-]+$/, "Invalid recovery token"),
    loginPassword: z.string().min(1).max(256),
  })
  .strict();

export const recoveryCompleteSchema = z
  .object({
    masterEnvelope: masterEnvelopeSchema,
    expectedKeyVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict();

export const adminCreateUserSchema = z
  .object({
    username: usernameSchema,
    adminPassword: z.string().min(1).max(256),
  })
  .strict();

export const adminReauthSchema = z.object({ adminPassword: z.string().min(1).max(256) }).strict();

export const adminBlockUserSchema = z
  .object({
    adminPassword: z.string().min(1).max(256),
    action: z.enum(["block", "unblock"]),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const adminPasswordSchema = adminReauthSchema;

export const adminPolicySchema = z
  .object({
    adminPassword: z.string().min(1).max(256),
    vaultAutoLockMinutes: z.number().int().min(1).max(240),
    loginMaxAttempts: z.number().int().min(3).max(20),
    loginWindowMinutes: z.number().int().min(1).max(120),
    loginLockMinutes: z.number().int().min(1).max(240),
  })
  .strict();

export const adminUpdateRequestSchema = z
  .object({
    adminPassword: z.string().min(1).max(256),
  })
  .strict();

export const backupPayloadSchema = z
  .object({
    format: z.literal("aegis-vault-backup"),
    version: z.literal(1),
    createdAt: z.string().min(1).max(64),
    appVersion: z.string().max(64).optional(),
    tables: z.record(
      z.string().regex(/^[a-z0-9_]{1,63}$/, "Invalid table name"),
      z.array(z.record(z.string(), z.unknown())),
    ),
  })
  .strict();

export const backupRestoreSchema = z
  .object({
    adminPassword: z.string().min(1).max(256),
    backup: backupPayloadSchema,
  })
  .strict();

export const userReauthSchema = z.object({ loginPassword: z.string().min(1).max(256) }).strict();

export const userBackupPayloadSchema = z
  .object({
    format: z.literal("aegis-vault-user-backup"),
    version: z.literal(1),
    ownerId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "Invalid owner"),
    createdAt: z.string().min(1).max(64),
    appVersion: z.string().max(64).optional(),
    tables: z.record(
      z.string().regex(/^[a-z0-9_]{1,63}$/, "Invalid table name"),
      z.array(z.record(z.string(), z.unknown())),
    ),
  })
  .strict();

export const userBackupRestoreSchema = z
  .object({
    loginPassword: z.string().min(1).max(256),
    backup: userBackupPayloadSchema,
  })
  .strict();

export const adminUserBackupRestoreSchema = z
  .object({
    adminPassword: z.string().min(1).max(256),
    backup: userBackupPayloadSchema,
  })
  .strict();

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  userId: z.string().max(64).optional(),
  action: z.string().max(80).optional(),
});

export type ActivateAccountInput = z.infer<typeof activateAccountSchema>;
export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
