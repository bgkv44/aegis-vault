import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";

type CborValue = number | string | boolean | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function cborLength(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  if (length < 65_536) {
    const out = Buffer.alloc(3);
    out[0] = (major << 5) | 25;
    out.writeUInt16BE(length, 1);
    return out;
  }
  const out = Buffer.alloc(5);
  out[0] = (major << 5) | 26;
  out.writeUInt32BE(length, 1);
  return out;
}

function cbor(value: CborValue): Buffer {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("Only integer CBOR numbers are supported");
    return value >= 0 ? cborLength(0, value) : cborLength(1, -1 - value);
  }
  if (typeof value === "boolean") return Buffer.from([value ? 0xf5 : 0xf4]);
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([cborLength(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) {
    const bytes = Buffer.from(value);
    return Buffer.concat([cborLength(2, bytes.length), bytes]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([cborLength(4, value.length), ...value.map(cbor)]);
  }
  if (value instanceof Map) {
    const parts: Buffer[] = [cborLength(5, value.size)];
    for (const [key, entry] of value) {
      parts.push(cbor(key), cbor(entry));
    }
    return Buffer.concat(parts);
  }
  throw new Error("Unsupported CBOR value");
}

export type SoftwareAuthenticator = {
  credentialId: string;
  credentialIdBytes: Buffer;
  privateKey: KeyObject;
  cosePublicKey: Buffer;
};

export function createSoftwareAuthenticator(): SoftwareAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string; y?: string };
  if (!jwk.x || !jwk.y) throw new Error("Unable to export EC public key");
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  const cosePublicKey = cbor(
    new Map<CborValue, CborValue>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, x],
      [-3, y],
    ]),
  );
  const credentialIdBytes = randomBytes(32);
  return {
    credentialId: credentialIdBytes.toString("base64url"),
    credentialIdBytes,
    privateKey,
    cosePublicKey,
  };
}

function clientDataJson(type: "webauthn.create" | "webauthn.get", challenge: string, origin: string): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), "utf8");
}

function registrationAuthData(params: {
  rpId: string;
  userVerified: boolean;
  credentialIdBytes: Buffer;
  cosePublicKey: Buffer;
}): Buffer {
  const rpIdHash = createHash("sha256").update(params.rpId).digest();
  const flags = 0x01 | 0x40 | (params.userVerified ? 0x04 : 0);
  const counter = Buffer.alloc(4);
  const aaguid = Buffer.alloc(16);
  const idLength = Buffer.alloc(2);
  idLength.writeUInt16BE(params.credentialIdBytes.length, 0);
  return Buffer.concat([
    rpIdHash,
    Buffer.from([flags]),
    counter,
    aaguid,
    idLength,
    params.credentialIdBytes,
    params.cosePublicKey,
  ]);
}

export function makeRegistrationResponse(params: {
  authenticator: SoftwareAuthenticator;
  challenge: string;
  origin: string;
  rpId: string;
  userVerified: boolean;
}): Record<string, unknown> {
  const authData = registrationAuthData({
    rpId: params.rpId,
    userVerified: params.userVerified,
    credentialIdBytes: params.authenticator.credentialIdBytes,
    cosePublicKey: params.authenticator.cosePublicKey,
  });
  const attestationObject = cbor(
    new Map<CborValue, CborValue>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]),
  );
  return {
    id: params.authenticator.credentialId,
    rawId: params.authenticator.credentialId,
    type: "public-key",
    response: {
      clientDataJSON: clientDataJson("webauthn.create", params.challenge, params.origin).toString("base64url"),
      attestationObject: attestationObject.toString("base64url"),
      transports: ["internal"],
    },
    clientExtensionResults: {},
  };
}

function assertionAuthData(params: { rpId: string; userVerified: boolean; counter: number }): Buffer {
  const rpIdHash = createHash("sha256").update(params.rpId).digest();
  const flags = 0x01 | (params.userVerified ? 0x04 : 0);
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(params.counter, 0);
  return Buffer.concat([rpIdHash, Buffer.from([flags]), counter]);
}

export function makeAuthenticationResponse(params: {
  authenticator: SoftwareAuthenticator;
  challenge: string;
  origin: string;
  rpId: string;
  userVerified: boolean;
  counter?: number;
}): Record<string, unknown> {
  const clientData = clientDataJson("webauthn.get", params.challenge, params.origin);
  const authData = assertionAuthData({
    rpId: params.rpId,
    userVerified: params.userVerified,
    counter: params.counter ?? 1,
  });
  const clientDataHash = createHash("sha256").update(clientData).digest();
  const signature = sign("sha256", Buffer.concat([authData, clientDataHash]), params.authenticator.privateKey);
  return {
    id: params.authenticator.credentialId,
    rawId: params.authenticator.credentialId,
    type: "public-key",
    response: {
      clientDataJSON: clientData.toString("base64url"),
      authenticatorData: authData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
    clientExtensionResults: {},
  };
}
