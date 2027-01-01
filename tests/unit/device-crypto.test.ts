import { describe, expect, it } from "vitest";
import {
  createDeviceIdentity,
  signDeviceChallenge,
  unwrapVaultKeyFromDevice,
  wrapVaultKeyForDevice,
} from "@/lib/crypto/device";
import { base64UrlToBytes, utf8ToBytes } from "@/lib/crypto/codec";
import { deviceChallengeMessage } from "@/lib/device-auth";
import { DEVICE_CHALLENGE_PURPOSE } from "@/lib/crypto/constants";

function bytes(length = 32): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

async function newUnlockKey(): Promise<CryptoKey> {
  return (await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])) as CryptoKey;
}

describe("trusted device cryptography", () => {
  it("creates non-extractable signing and unlock keys and wraps the same Vault Key", async () => {
    const vaultKey = bytes();
    const identity = await createDeviceIdentity({
      userId: "user-1",
      vaultId: "11111111-1111-4111-8111-111111111111",
      keyVersion: 1,
      vaultKey,
      name: "Chrome · Windows",
    });

    expect(identity.signingKey.extractable).toBe(false);
    expect(identity.unlockKey.extractable).toBe(false);
    expect(identity.algorithm).toBe("ECDSA-P256-SHA256");
    expect(identity.envelope.algorithm).toBe("AES-256-GCM");
    expect(identity.envelope.keyVersion).toBe(1);
    expect(identity.envelope.ciphertext).toMatch(/^[A-Za-z0-9+/]{64}$/);
    expect(identity.envelope.nonce).toMatch(/^[A-Za-z0-9+/]{16}$/);
    expect(identity.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);

    const unwrapped = await unwrapVaultKeyFromDevice({
      envelope: identity.envelope,
      unlockKey: identity.unlockKey,
      userId: "user-1",
      vaultId: "11111111-1111-4111-8111-111111111111",
      deviceId: identity.deviceId,
    });
    expect(Array.from(unwrapped)).toEqual(Array.from(vaultKey));
  });

  it("rejects the device envelope when AAD context, ciphertext or unlock key does not match", async () => {
    const vaultKey = bytes();
    const userId = "user-1";
    const vaultId = "11111111-1111-4111-8111-111111111111";
    const identity = await createDeviceIdentity({ userId, vaultId, keyVersion: 1, vaultKey, name: "Test" });
    const base = {
      envelope: identity.envelope,
      unlockKey: identity.unlockKey,
      userId,
      vaultId,
      deviceId: identity.deviceId,
    };

    await expect(unwrapVaultKeyFromDevice({ ...base, userId: "user-2" })).rejects.toThrow();
    await expect(
      unwrapVaultKeyFromDevice({ ...base, vaultId: "22222222-2222-4222-8222-222222222222" }),
    ).rejects.toThrow();
    await expect(unwrapVaultKeyFromDevice({ ...base, deviceId: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow();
    await expect(unwrapVaultKeyFromDevice({ ...base, unlockKey: await newUnlockKey() })).rejects.toThrow();

    // Envelope substitution: key version is part of AAD.
    await expect(
      unwrapVaultKeyFromDevice({ ...base, envelope: { ...identity.envelope, keyVersion: 2 } }),
    ).rejects.toThrow();

    // Tampered ciphertext fails authentication.
    const tampered = identity.envelope.ciphertext.startsWith("A")
      ? `B${identity.envelope.ciphertext.slice(1)}`
      : `A${identity.envelope.ciphertext.slice(1)}`;
    await expect(
      unwrapVaultKeyFromDevice({ ...base, envelope: { ...identity.envelope, ciphertext: tampered } }),
    ).rejects.toThrow();
  });

  it("uses a fresh nonce for every device wrap and signs challenges with ECDSA P-256", async () => {
    const vaultKey = bytes();
    const identity = await createDeviceIdentity({
      userId: "user-1",
      vaultId: "11111111-1111-4111-8111-111111111111",
      keyVersion: 1,
      vaultKey,
      name: "Test",
    });
    const second = await wrapVaultKeyForDevice({
      vaultKey,
      unlockKey: identity.unlockKey,
      userId: "user-1",
      vaultId: "11111111-1111-4111-8111-111111111111",
      deviceId: identity.deviceId,
      keyVersion: 1,
    });
    expect(second.nonce).not.toBe(identity.envelope.nonce);
    expect(second.ciphertext).not.toBe(identity.envelope.ciphertext);

    const message = deviceChallengeMessage({
      challengeId: "33333333-3333-4333-8333-333333333333",
      challenge: "random-challenge",
      userId: "user-1",
      deviceId: identity.deviceId,
      sessionId: "session-1",
      purpose: DEVICE_CHALLENGE_PURPOSE,
      origin: "http://127.0.0.1:3000",
    });
    const signature = await signDeviceChallenge(identity.signingKey, message);
    const publicKey = await globalThis.crypto.subtle.importKey(
      "spki",
      toArrayBuffer(base64UrlToBytes(identity.publicKey)),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const valid = await globalThis.crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      toArrayBuffer(base64UrlToBytes(signature)),
      toArrayBuffer(utf8ToBytes(message)),
    );
    expect(valid).toBe(true);

    const tampered = await globalThis.crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      toArrayBuffer(base64UrlToBytes(signature)),
      toArrayBuffer(utf8ToBytes(`${message}:tampered`)),
    );
    expect(tampered).toBe(false);
  });
});
