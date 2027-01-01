import sodium from "libsodium-wrappers-sumo";
import { base64ToBytes, base32Decode, base32Encode, bytesToBase64, bytesToUtf8, utf8ToBytes } from "@/lib/crypto/codec";
import {
  ARGON2_MAX_MEM,
  ARGON2_MAX_OPS,
  ARGON2_MEM_LIMIT,
  ARGON2_MIN_MEM,
  ARGON2_MIN_OPS,
  ARGON2_OPS_LIMIT,
  ARGON2_PARALLELISM,
  CRYPTO_VERSION,
  KEY_BYTES,
  MASTER_KDF,
  MAX_PAYLOAD_BYTES,
  NONCE_BYTES,
  RECOVERY_INFO,
  RECOVERY_KDF,
  RECOVERY_SALT_BYTES,
  SALT_BYTES,
  keyEnvelopeAad,
  recoveryEnvelopeAad,
} from "@/lib/crypto/constants";

export type CryptoErrorCode =
  | "INVALID_ENVELOPE"
  | "INVALID_PAYLOAD"
  | "INVALID_RECOVERY_KEY"
  | "DECRYPT_FAILED"
  | "UNSUPPORTED_VERSION"
  | "PAYLOAD_TOO_LARGE";

export class VaultCryptoError extends Error {
  readonly code: CryptoErrorCode;
  constructor(code: CryptoErrorCode, message: string) {
    super(message);
    this.name = "VaultCryptoError";
    this.code = code;
  }
}

export type EncryptedBlob = {
  ciphertext: string;
  nonce: string;
  cryptoVersion: typeof CRYPTO_VERSION;
};

export type MasterEnvelope = EncryptedBlob & {
  kdf: typeof MASTER_KDF;
  kdfOpsLimit: number;
  kdfMemLimit: number;
  kdfParallelism: number;
  salt: string;
};

export type RecoveryEnvelope = EncryptedBlob & {
  kdf: typeof RECOVERY_KDF;
  salt: string;
};

let sodiumReady: Promise<typeof sodium> | null = null;

export async function getSodium(): Promise<typeof sodium> {
  if (!sodiumReady) {
    sodiumReady = sodium.ready.then(() => sodium);
  }
  return sodiumReady;
}

function assertVersion(version: string): void {
  if (version !== CRYPTO_VERSION) {
    throw new VaultCryptoError("UNSUPPORTED_VERSION", "Unsupported encryption version");
  }
}

function decodeNonce(nonce: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(nonce);
  } catch {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Malformed nonce");
  }
  if (bytes.length !== NONCE_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid nonce length");
  return bytes;
}

function decodeCiphertext(ciphertext: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(ciphertext);
  } catch {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Malformed ciphertext");
  }
  if (bytes.length < 16 || bytes.length > MAX_PAYLOAD_BYTES + 16) {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid ciphertext length");
  }
  return bytes;
}

async function aeadEncrypt(
  plaintext: Uint8Array,
  key: Uint8Array,
  aad: string,
): Promise<EncryptedBlob> {
  const s = await getSodium();
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const ciphertext = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    utf8ToBytes(aad),
    null,
    nonce,
    key,
  );
  return {
    ciphertext: bytesToBase64(ciphertext),
    nonce: bytesToBase64(nonce),
    cryptoVersion: CRYPTO_VERSION,
  };
}

async function aeadDecrypt(
  blob: Pick<EncryptedBlob, "ciphertext" | "nonce" | "cryptoVersion">,
  key: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  assertVersion(blob.cryptoVersion);
  const s = await getSodium();
  const nonce = decodeNonce(blob.nonce);
  const ciphertext = decodeCiphertext(blob.ciphertext);
  if (key.length !== KEY_BYTES) throw new VaultCryptoError("DECRYPT_FAILED", "Invalid key");
  try {
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      utf8ToBytes(aad),
      nonce,
      key,
    );
  } catch {
    throw new VaultCryptoError("DECRYPT_FAILED", "Decryption failed");
  }
}

// ─────────────────────────────────────────────────────────────
// Vault key + master-password envelope
// ─────────────────────────────────────────────────────────────

export async function generateVaultKey(): Promise<Uint8Array> {
  const s = await getSodium();
  return s.randombytes_buf(KEY_BYTES);
}

/** Proves possession of the vault key without sending the key itself. */
export async function computeVaultKeyVerifier(vaultKey: Uint8Array, vaultId: string): Promise<string> {
  if (vaultKey.length !== KEY_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid vault key");
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    arrayBufferOf(vaultKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const proof = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    arrayBufferOf(utf8ToBytes(`aegis:${CRYPTO_VERSION}:vault-key-verifier:${vaultId}`)),
  );
  return bytesToBase64(new Uint8Array(proof));
}

export async function deriveMasterKek(
  masterPassword: string,
  salt: Uint8Array,
  params: { opsLimit: number; memLimit: number },
): Promise<Uint8Array> {
  const s = await getSodium();
  if (salt.length !== SALT_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid KDF salt");
  return s.crypto_pwhash(
    KEY_BYTES,
    masterPassword,
    salt,
    params.opsLimit,
    params.memLimit,
    s.crypto_pwhash_ALG_ARGON2ID13,
    "uint8array",
  );
}

export async function wrapVaultKey(
  vaultKey: Uint8Array,
  masterPassword: string,
  vaultId: string,
): Promise<MasterEnvelope> {
  if (vaultKey.length !== KEY_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid vault key");
  const s = await getSodium();
  const salt = s.randombytes_buf(SALT_BYTES);
  const kek = await deriveMasterKek(masterPassword, salt, {
    opsLimit: ARGON2_OPS_LIMIT,
    memLimit: ARGON2_MEM_LIMIT,
  });
  try {
    const blob = await aeadEncrypt(vaultKey, kek, keyEnvelopeAad(vaultId));
    return {
      ...blob,
      kdf: MASTER_KDF,
      kdfOpsLimit: ARGON2_OPS_LIMIT,
      kdfMemLimit: ARGON2_MEM_LIMIT,
      kdfParallelism: ARGON2_PARALLELISM,
      salt: bytesToBase64(salt),
    };
  } finally {
    s.memzero(kek);
  }
}

export async function unwrapVaultKey(
  envelope: MasterEnvelope,
  masterPassword: string,
  vaultId: string,
): Promise<Uint8Array> {
  if (
    envelope.kdf !== MASTER_KDF ||
    envelope.kdfParallelism !== ARGON2_PARALLELISM ||
    !Number.isInteger(envelope.kdfOpsLimit) ||
    !Number.isInteger(envelope.kdfMemLimit) ||
    envelope.kdfOpsLimit < ARGON2_MIN_OPS ||
    envelope.kdfOpsLimit > ARGON2_MAX_OPS ||
    envelope.kdfMemLimit < ARGON2_MIN_MEM ||
    envelope.kdfMemLimit > ARGON2_MAX_MEM
  ) {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Unsupported KDF parameters");
  }
  let salt: Uint8Array;
  try {
    salt = base64ToBytes(envelope.salt);
  } catch {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Malformed KDF salt");
  }
  if (salt.length !== SALT_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid KDF salt");

  const s = await getSodium();
  const kek = await deriveMasterKek(masterPassword, salt, {
    opsLimit: envelope.kdfOpsLimit,
    memLimit: envelope.kdfMemLimit,
  });
  try {
    const vaultKey = await aeadDecrypt(envelope, kek, keyEnvelopeAad(vaultId));
    if (vaultKey.length !== KEY_BYTES) throw new VaultCryptoError("DECRYPT_FAILED", "Invalid vault key");
    return vaultKey;
  } finally {
    s.memzero(kek);
  }
}

// ─────────────────────────────────────────────────────────────
// Recovery key envelope
// ─────────────────────────────────────────────────────────────

/** Copies bytes into a plain ArrayBuffer for Web Crypto (TS 7 BufferSource typing). */
function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function checksumForKey(keyBytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", arrayBufferOf(keyBytes));
  return new Uint8Array(digest).slice(0, 3);
}

function groupRecoveryKey(encoded: string): string {
  return encoded.match(/.{1,4}/g)?.join("-") ?? encoded;
}

/** Generates a 256-bit recovery key with a 24-bit checksum, in 14 groups of 4. */
export async function generateRecoveryKey(): Promise<string> {
  const s = await getSodium();
  const key = s.randombytes_buf(KEY_BYTES);
  const checksum = await checksumForKey(key);
  const combined = new Uint8Array(KEY_BYTES + 3);
  combined.set(key, 0);
  combined.set(checksum, KEY_BYTES);
  s.memzero(key);
  return groupRecoveryKey(base32Encode(combined));
}

/** Parses and validates a recovery key. Returns the 32-byte key material. */
export async function parseRecoveryKey(input: string): Promise<Uint8Array> {
  let decoded: Uint8Array;
  try {
    decoded = base32Decode(input);
  } catch {
    throw new VaultCryptoError("INVALID_RECOVERY_KEY", "Invalid recovery key format");
  }
  if (decoded.length !== KEY_BYTES + 3) {
    throw new VaultCryptoError("INVALID_RECOVERY_KEY", "Invalid recovery key length");
  }
  const key = decoded.slice(0, KEY_BYTES);
  const checksum = decoded.slice(KEY_BYTES);
  const expected = await checksumForKey(key);
  let diff = 0;
  for (let i = 0; i < 3; i += 1) diff |= (checksum[i] ?? 0) ^ (expected[i] ?? 0);
  if (diff !== 0) {
    throw new VaultCryptoError("INVALID_RECOVERY_KEY", "Recovery key checksum mismatch");
  }
  return key;
}

async function deriveRecoveryKek(recoveryKeyBytes: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  if (recoveryKeyBytes.length !== KEY_BYTES || salt.length !== RECOVERY_SALT_BYTES) {
    throw new VaultCryptoError("INVALID_RECOVERY_KEY", "Invalid recovery key material");
  }
  const baseKey = await crypto.subtle.importKey("raw", arrayBufferOf(recoveryKeyBytes), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: arrayBufferOf(salt),
      info: arrayBufferOf(utf8ToBytes(RECOVERY_INFO)),
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

export async function wrapVaultKeyWithRecovery(
  vaultKey: Uint8Array,
  recoveryKey: string,
  vaultId: string,
): Promise<RecoveryEnvelope> {
  if (vaultKey.length !== KEY_BYTES) throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid vault key");
  const s = await getSodium();
  const recoveryBytes = await parseRecoveryKey(recoveryKey);
  const salt = s.randombytes_buf(RECOVERY_SALT_BYTES);
  const kek = await deriveRecoveryKek(recoveryBytes, salt);
  try {
    const blob = await aeadEncrypt(vaultKey, kek, recoveryEnvelopeAad(vaultId));
    return {
      ...blob,
      kdf: RECOVERY_KDF,
      salt: bytesToBase64(salt),
    };
  } finally {
    s.memzero(recoveryBytes);
    s.memzero(kek);
  }
}

export async function unwrapVaultKeyWithRecovery(
  envelope: RecoveryEnvelope,
  recoveryKey: string,
  vaultId: string,
): Promise<Uint8Array> {
  if (envelope.kdf !== RECOVERY_KDF) {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Unsupported recovery KDF");
  }
  let salt: Uint8Array;
  try {
    salt = base64ToBytes(envelope.salt);
  } catch {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Malformed recovery salt");
  }
  if (salt.length !== RECOVERY_SALT_BYTES) {
    throw new VaultCryptoError("INVALID_ENVELOPE", "Invalid recovery salt");
  }
  const recoveryBytes = await parseRecoveryKey(recoveryKey);
  const s = await getSodium();
  const kek = await deriveRecoveryKek(recoveryBytes, salt);
  try {
    const vaultKey = await aeadDecrypt(envelope, kek, recoveryEnvelopeAad(vaultId));
    if (vaultKey.length !== KEY_BYTES) throw new VaultCryptoError("DECRYPT_FAILED", "Invalid vault key");
    return vaultKey;
  } finally {
    s.memzero(recoveryBytes);
    s.memzero(kek);
  }
}

// ─────────────────────────────────────────────────────────────
// Data payload encryption (items, notes, categories, ...)
// ─────────────────────────────────────────────────────────────

export async function encryptJson(
  value: unknown,
  vaultKey: Uint8Array,
  aad: string,
): Promise<EncryptedBlob> {
  const plaintext = utf8ToBytes(JSON.stringify(value));
  if (plaintext.length > MAX_PAYLOAD_BYTES) {
    throw new VaultCryptoError("PAYLOAD_TOO_LARGE", "Payload is too large");
  }
  return aeadEncrypt(plaintext, vaultKey, aad);
}

export async function decryptJson<T>(
  blob: Pick<EncryptedBlob, "ciphertext" | "nonce" | "cryptoVersion">,
  vaultKey: Uint8Array,
  aad: string,
): Promise<T> {
  const plaintext = await aeadDecrypt(blob, vaultKey, aad);
  try {
    return JSON.parse(bytesToUtf8(plaintext)) as T;
  } catch {
    throw new VaultCryptoError("INVALID_PAYLOAD", "Decrypted payload is not valid JSON");
  }
}

export async function encryptBytes(
  plaintext: Uint8Array,
  vaultKey: Uint8Array,
  aad: string,
): Promise<EncryptedBlob> {
  if (plaintext.length > MAX_PAYLOAD_BYTES) {
    throw new VaultCryptoError("PAYLOAD_TOO_LARGE", "Payload is too large");
  }
  return aeadEncrypt(plaintext, vaultKey, aad);
}

export async function decryptBytes(
  blob: Pick<EncryptedBlob, "ciphertext" | "nonce" | "cryptoVersion">,
  vaultKey: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  return aeadDecrypt(blob, vaultKey, aad);
}

/** Best-effort key erasure. JS strings cannot be zeroed; Uint8Arrays can. */
export async function zeroize(...arrays: Array<Uint8Array | null | undefined>): Promise<void> {
  const s = await getSodium();
  for (const array of arrays) {
    if (array && array.length > 0) s.memzero(array);
  }
}
