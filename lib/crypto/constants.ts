export const CRYPTO_VERSION = "v1" as const;

/** Master-password KDF: Argon2id v1.3 (libsodium crypto_pwhash). */
export const MASTER_KDF = "argon2id13" as const;
export const ARGON2_OPS_LIMIT = 3;
export const ARGON2_MEM_LIMIT = 64 * 1024 * 1024; // 64 MiB, above OWASP minimum (19 MiB, t=2)
export const ARGON2_PARALLELISM = 1;
export const ARGON2_MIN_OPS = 2;
export const ARGON2_MAX_OPS = 10;
export const ARGON2_MIN_MEM = 19 * 1024 * 1024;
export const ARGON2_MAX_MEM = 256 * 1024 * 1024;

/** Recovery-key wrapping uses HKDF-SHA-256 over 256-bit random key material. */
export const RECOVERY_KDF = "hkdf-sha256" as const;
export const RECOVERY_INFO = "aegis-v1-recovery-key";

export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const SALT_BYTES = 16;
export const RECOVERY_SALT_BYTES = 32;
export const MIN_MASTER_PASSWORD_LENGTH = 12;
export const MAX_MASTER_PASSWORD_LENGTH = 256;
export const MIN_LOGIN_PASSWORD_LENGTH = 12;
export const MAX_LOGIN_PASSWORD_LENGTH = 128;

/** Upper bound for a single encrypted JSON payload (after parsing base64). */
export const MAX_PAYLOAD_BYTES = 512 * 1024;

export const MASTER_PASSWORD_MIN_LENGTH = MIN_MASTER_PASSWORD_LENGTH;

export type EncryptedPayloadKind = "item" | "category" | "tag" | "note" | "notebook";

export function dataAad(kind: EncryptedPayloadKind, userId: string, id: string): string {
  return `aegis:${CRYPTO_VERSION}:${kind}:${userId}:${id}`;
}

export function keyEnvelopeAad(vaultId: string): string {
  return `aegis:${CRYPTO_VERSION}:key-envelope:${vaultId}`;
}

export function recoveryEnvelopeAad(vaultId: string): string {
  return `aegis:${CRYPTO_VERSION}:recovery-envelope:${vaultId}`;
}

/** Trusted-device auto-unlock parameters. */
export const DEVICE_SIGNING_ALGORITHM = "ECDSA-P256-SHA256" as const;
export const DEVICE_ENVELOPE_ALGORITHM = "AES-256-GCM" as const;
export const DEVICE_ENVELOPE_NONCE_BYTES = 12;
export const DEVICE_CHALLENGE_PURPOSE = "auto_unlock" as const;
export const DEVICE_CHALLENGE_TTL_SECONDS = 60;

export function deviceEnvelopeAad(
  userId: string,
  vaultId: string,
  deviceId: string,
  algorithm: string,
  keyVersion: number,
): string {
  return `aegis:${CRYPTO_VERSION}:device-envelope:${userId}:${vaultId}:${deviceId}:${algorithm}:${keyVersion}`;
}
