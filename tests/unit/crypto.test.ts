import { describe, expect, it } from "vitest";
import {
  generateRecoveryKey,
  generateVaultKey,
  parseRecoveryKey,
  unwrapVaultKey,
  unwrapVaultKeyWithRecovery,
  VaultCryptoError,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
} from "@/lib/crypto/vault";
import { dataAad, keyEnvelopeAad, MAX_PAYLOAD_BYTES, NONCE_BYTES, recoveryEnvelopeAad } from "@/lib/crypto/constants";
import { decryptJson, encryptJson } from "@/lib/crypto/vault";
import { base64ToBytes, bytesToBase64 } from "@/lib/crypto/codec";

const VAULT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "user-123";
const ITEM_ID = "22222222-2222-4222-8222-222222222222";
const MASTER = "correct horse battery staple 42";

describe("vault key envelope", () => {
  it("wraps and unwraps the same 32-byte vault key", async () => {
    const vaultKey = await generateVaultKey();
    expect(vaultKey).toHaveLength(32);
    const envelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    expect(envelope.kdf).toBe("argon2id13");
    expect(base64ToBytes(envelope.salt)).toHaveLength(16);
    expect(base64ToBytes(envelope.nonce)).toHaveLength(NONCE_BYTES);
    const unwrapped = await unwrapVaultKey(envelope, MASTER, VAULT_ID);
    expect(Array.from(unwrapped)).toEqual(Array.from(vaultKey));
    expect(JSON.stringify(envelope)).not.toContain(Buffer.from(vaultKey).toString("base64"));
  });

  it("rejects a wrong master password", async () => {
    const vaultKey = await generateVaultKey();
    const envelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    await expect(unwrapVaultKey(envelope, "wrong password entirely", VAULT_ID)).rejects.toMatchObject({
      code: "DECRYPT_FAILED",
    });
  });

  it("rejects ciphertext tampering (AEAD)", async () => {
    const vaultKey = await generateVaultKey();
    const envelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    const bytes = base64ToBytes(envelope.ciphertext);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    await expect(
      unwrapVaultKey({ ...envelope, ciphertext: bytesToBase64(bytes) }, MASTER, VAULT_ID),
    ).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
  });

  it("binds the envelope to the vault id via AAD", async () => {
    const vaultKey = await generateVaultKey();
    const envelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    await expect(
      unwrapVaultKey(envelope, MASTER, "33333333-3333-4333-8333-333333333333"),
    ).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    expect(keyEnvelopeAad(VAULT_ID)).toContain(VAULT_ID);
  });

  it("rejects unsupported KDF parameters", async () => {
    const vaultKey = await generateVaultKey();
    const envelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    await expect(
      unwrapVaultKey({ ...envelope, kdfMemLimit: 1024 }, MASTER, VAULT_ID),
    ).rejects.toMatchObject({ code: "INVALID_ENVELOPE" });
    await expect(
      unwrapVaultKey({ ...envelope, kdfOpsLimit: 99 }, MASTER, VAULT_ID),
    ).rejects.toMatchObject({ code: "INVALID_ENVELOPE" });
  });

  it("uses a fresh salt and nonce on every wrap", async () => {
    const vaultKey = await generateVaultKey();
    const first = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    const second = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);
    expect(first.salt).not.toBe(second.salt);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("rewraps the same Vault Key with a new master password while the recovery envelope keeps working", async () => {
    const vaultKey = await generateVaultKey();
    const recoveryKey = await generateRecoveryKey();
    const recoveryEnvelope = await wrapVaultKeyWithRecovery(vaultKey, recoveryKey, VAULT_ID);
    const oldMasterEnvelope = await wrapVaultKey(vaultKey, MASTER, VAULT_ID);

    const recoveredKey = await unwrapVaultKeyWithRecovery(recoveryEnvelope, recoveryKey, VAULT_ID);
    const newMaster = "new master password after recovery 2026";
    const newMasterEnvelope = await wrapVaultKey(recoveredKey, newMaster, VAULT_ID);

    const unwrapped = await unwrapVaultKey(newMasterEnvelope, newMaster, VAULT_ID);
    expect(Array.from(unwrapped)).toEqual(Array.from(vaultKey));
    await expect(unwrapVaultKey(newMasterEnvelope, MASTER, VAULT_ID)).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    expect(Array.from(await unwrapVaultKeyWithRecovery(recoveryEnvelope, recoveryKey, VAULT_ID))).toEqual(Array.from(vaultKey));
    expect(newMasterEnvelope.ciphertext).not.toBe(oldMasterEnvelope.ciphertext);
  });
});

describe("recovery key envelope", () => {
  it("generates a grouped recovery key and parses it back", async () => {
    const key = await generateRecoveryKey();
    expect(key).toMatch(/^[A-Z2-9]{4}(?:-[A-Z2-9]{4}){13}$/);
    const bytes = await parseRecoveryKey(key);
    expect(bytes).toHaveLength(32);
  });

  it("wraps and unwraps the vault key with a recovery key", async () => {
    const vaultKey = await generateVaultKey();
    const recoveryKey = await generateRecoveryKey();
    const envelope = await wrapVaultKeyWithRecovery(vaultKey, recoveryKey, VAULT_ID);
    expect(envelope.kdf).toBe("hkdf-sha256");
    const unwrapped = await unwrapVaultKeyWithRecovery(envelope, recoveryKey, VAULT_ID);
    expect(Array.from(unwrapped)).toEqual(Array.from(vaultKey));
    expect(recoveryEnvelopeAad(VAULT_ID)).toContain(VAULT_ID);
  });

  it("rejects a wrong recovery key", async () => {
    const vaultKey = await generateVaultKey();
    const recoveryKey = await generateRecoveryKey();
    const otherKey = await generateRecoveryKey();
    const envelope = await wrapVaultKeyWithRecovery(vaultKey, recoveryKey, VAULT_ID);
    await expect(unwrapVaultKeyWithRecovery(envelope, otherKey, VAULT_ID)).rejects.toBeInstanceOf(VaultCryptoError);
  });

  it("detects a mistyped recovery key via the checksum", async () => {
    const key = await generateRecoveryKey();
    const chars = key.split("");
    const index = chars.findIndex((char) => /[A-Z2-9]/.test(char));
    chars[index] = chars[index] === "A" ? "B" : "A";
    await expect(parseRecoveryKey(chars.join(""))).rejects.toMatchObject({ code: "INVALID_RECOVERY_KEY" });
  });

  it("rejects malformed recovery keys", async () => {
    await expect(parseRecoveryKey("not-a-key")).rejects.toMatchObject({ code: "INVALID_RECOVERY_KEY" });
    await expect(parseRecoveryKey("")).rejects.toMatchObject({ code: "INVALID_RECOVERY_KEY" });
  });
});

describe("payload encryption", () => {
  it("encrypts and decrypts JSON with AAD", async () => {
    const vaultKey = await generateVaultKey();
    const aad = dataAad("item", USER_ID, ITEM_ID);
    const payload = { title: "GitHub", username: "octocat", password: "s3cret-value", customFields: [] };
    const blob = await encryptJson(payload, vaultKey, aad);
    expect(blob.cryptoVersion).toBe("v1");
    expect(blob.ciphertext).not.toContain("GitHub");
    expect(blob.ciphertext).not.toContain("s3cret");
    const decrypted = await decryptJson<typeof payload>(blob, vaultKey, aad);
    expect(decrypted).toEqual(payload);
  });

  it("fails with a different AAD (prevents record swapping)", async () => {
    const vaultKey = await generateVaultKey();
    const blob = await encryptJson({ title: "A" }, vaultKey, dataAad("item", USER_ID, ITEM_ID));
    await expect(
      decryptJson(blob, vaultKey, dataAad("item", "other-user", ITEM_ID)),
    ).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    await expect(
      decryptJson(blob, vaultKey, dataAad("item", USER_ID, "44444444-4444-4444-8444-444444444444")),
    ).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
  });

  it("fails with a different key", async () => {
    const keyA = await generateVaultKey();
    const keyB = await generateVaultKey();
    const aad = dataAad("note", USER_ID, ITEM_ID);
    const blob = await encryptJson({ content: "private" }, keyA, aad);
    await expect(decryptJson(blob, keyB, aad)).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
  });

  it("uses a unique nonce for identical plaintexts", async () => {
    const vaultKey = await generateVaultKey();
    const aad = dataAad("category", USER_ID, ITEM_ID);
    const first = await encryptJson({ name: "Same" }, vaultKey, aad);
    const second = await encryptJson({ name: "Same" }, vaultKey, aad);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("rejects unknown crypto versions", async () => {
    const vaultKey = await generateVaultKey();
    const aad = dataAad("item", USER_ID, ITEM_ID);
    const blob = await encryptJson({ title: "A" }, vaultKey, aad);
    await expect(decryptJson({ ...blob, cryptoVersion: "v2" as unknown as typeof blob.cryptoVersion }, vaultKey, aad)).rejects.toMatchObject({
      code: "UNSUPPORTED_VERSION",
    });
  });

  it("rejects oversized payloads", async () => {
    const vaultKey = await generateVaultKey();
    const aad = dataAad("note", USER_ID, ITEM_ID);
    await expect(encryptJson({ content: "x".repeat(MAX_PAYLOAD_BYTES + 1) }, vaultKey, aad)).rejects.toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("zeroizes key buffers", async () => {
    const key = await generateVaultKey();
    await zeroize(key);
    expect(Array.from(key).every((byte) => byte === 0)).toBe(true);
  });
});
