import {
  KEY_BYTES,
  DEVICE_ENVELOPE_ALGORITHM,
  DEVICE_ENVELOPE_NONCE_BYTES,
  DEVICE_SIGNING_ALGORITHM,
  deviceEnvelopeAad,
} from "@/lib/crypto/constants";
import { base64ToBytes, base64UrlToBytes, bytesToBase64, bytesToBase64Url, utf8ToBytes } from "@/lib/crypto/codec";
import type { DeviceEnvelopeDTO } from "@/lib/types";

export type DeviceIdentity = {
  deviceId: string;
  name: string;
  publicKey: string;
  algorithm: typeof DEVICE_SIGNING_ALGORITHM;
  signingKey: CryptoKey;
  unlockKey: CryptoKey;
  envelope: DeviceEnvelopeDTO;
};

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === "undefined" || !globalThis.crypto.subtle) {
    throw new Error("Web Crypto API недоступен");
  }
  return globalThis.crypto.subtle;
}

export function isDeviceCryptoSupported(): boolean {
  return typeof globalThis.crypto !== "undefined" && Boolean(globalThis.crypto.subtle);
}

export async function wrapVaultKeyForDevice(params: {
  vaultKey: Uint8Array;
  unlockKey: CryptoKey;
  userId: string;
  vaultId: string;
  deviceId: string;
  keyVersion: number;
}): Promise<DeviceEnvelopeDTO> {
  if (params.vaultKey.length !== KEY_BYTES) throw new Error("Некорректный ключ хранилища");
  if (!Number.isInteger(params.keyVersion) || params.keyVersion < 1) throw new Error("Некорректная версия ключа");
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(DEVICE_ENVELOPE_NONCE_BYTES));
  const aad = deviceEnvelopeAad(
    params.userId,
    params.vaultId,
    params.deviceId,
    DEVICE_ENVELOPE_ALGORITHM,
    params.keyVersion,
  );
  const encrypted = await getSubtle().encrypt(
    {
      name: "AES-GCM",
      iv: arrayBufferOf(nonce),
      additionalData: arrayBufferOf(utf8ToBytes(aad)),
    },
    params.unlockKey,
    arrayBufferOf(params.vaultKey),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    nonce: bytesToBase64(nonce),
    algorithm: DEVICE_ENVELOPE_ALGORITHM,
    keyVersion: params.keyVersion,
  };
}

export async function unwrapVaultKeyFromDevice(params: {
  envelope: DeviceEnvelopeDTO;
  unlockKey: CryptoKey;
  userId: string;
  vaultId: string;
  deviceId: string;
}): Promise<Uint8Array> {
  const { envelope } = params;
  if (envelope.algorithm !== DEVICE_ENVELOPE_ALGORITHM) throw new Error("Неподдерживаемый алгоритм конверта устройства");
  if (!Number.isInteger(envelope.keyVersion) || envelope.keyVersion < 1) throw new Error("Некорректная версия ключа");
  let nonce: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    nonce = base64ToBytes(envelope.nonce);
    ciphertext = base64ToBytes(envelope.ciphertext);
  } catch {
    throw new Error("Повреждённый конверт ключа устройства");
  }
  if (nonce.length !== DEVICE_ENVELOPE_NONCE_BYTES) throw new Error("Некорректная длина nonce устройства");
  if (ciphertext.length !== KEY_BYTES + 16) throw new Error("Некорректная длина шифротекста устройства");
  const aad = deviceEnvelopeAad(
    params.userId,
    params.vaultId,
    params.deviceId,
    envelope.algorithm,
    envelope.keyVersion,
  );
  const decrypted = await getSubtle().decrypt(
    {
      name: "AES-GCM",
      iv: arrayBufferOf(nonce),
      additionalData: arrayBufferOf(utf8ToBytes(aad)),
    },
    params.unlockKey,
    arrayBufferOf(ciphertext),
  );
  const key = new Uint8Array(decrypted);
  if (key.length !== KEY_BYTES) {
    key.fill(0);
    throw new Error("Некорректный ключ хранилища в конверте устройства");
  }
  return key;
}

export async function createDeviceIdentity(params: {
  userId: string;
  vaultId: string;
  keyVersion: number;
  vaultKey: Uint8Array;
  name: string;
}): Promise<DeviceIdentity> {
  const subtle = getSubtle();
  const deviceId = globalThis.crypto.randomUUID();
  const signingPair = (await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const publicKeyDer = new Uint8Array(await subtle.exportKey("spki", signingPair.publicKey));
  const publicKey = bytesToBase64Url(publicKeyDer);
  const unlockKey = (await subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  )) as CryptoKey;
  const envelope = await wrapVaultKeyForDevice({
    vaultKey: params.vaultKey,
    unlockKey,
    userId: params.userId,
    vaultId: params.vaultId,
    deviceId,
    keyVersion: params.keyVersion,
  });
  return {
    deviceId,
    name: params.name,
    publicKey,
    algorithm: DEVICE_SIGNING_ALGORITHM,
    signingKey: signingPair.privateKey,
    unlockKey,
    envelope,
  };
}

export async function signDeviceChallenge(privateKey: CryptoKey, message: string): Promise<string> {
  const signature = await getSubtle().sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    arrayBufferOf(utf8ToBytes(message)),
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

export function decodeDeviceSignature(signature: string): Uint8Array {
  return base64UrlToBytes(signature);
}
