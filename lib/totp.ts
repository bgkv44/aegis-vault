export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export interface TotpOptions {
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
}

export interface GenerateTotpInput {
  secret: string;
  algorithm?: string;
  digits?: number;
  period?: number;
  timestamp?: number;
}

export class TotpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TotpError";
  }
}

const TOTP_ALGORITHMS: readonly TotpAlgorithm[] = ["SHA1", "SHA256", "SHA512"];
const HASH_NAMES: Record<TotpAlgorithm, string> = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA512: "SHA-512",
};
const DEFAULT_OPTIONS: TotpOptions = { algorithm: "SHA1", digits: 6, period: 30 };
const MIN_DIGITS = 6;
const MAX_DIGITS = 10;
const MAX_PERIOD_SECONDS = 3600;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MAX_SECRET_LENGTH = 4096;

function isTotpAlgorithm(value: string): value is TotpAlgorithm {
  return (TOTP_ALGORITHMS as readonly string[]).includes(value);
}

export function normalizeTotpOptions(input?: { algorithm?: unknown; digits?: unknown; period?: unknown }): TotpOptions {
  const algorithm = typeof input?.algorithm === "string" ? input.algorithm.trim().toUpperCase() : "";
  const digits =
    typeof input?.digits === "number" ? input.digits : Number.parseInt(String(input?.digits ?? ""), 10);
  const period =
    typeof input?.period === "number" ? input.period : Number.parseInt(String(input?.period ?? ""), 10);
  return {
    algorithm: isTotpAlgorithm(algorithm) ? algorithm : DEFAULT_OPTIONS.algorithm,
    digits:
      Number.isInteger(digits) && digits >= MIN_DIGITS && digits <= MAX_DIGITS ? digits : DEFAULT_OPTIONS.digits,
    period:
      Number.isInteger(period) && period >= 1 && period <= MAX_PERIOD_SECONDS ? period : DEFAULT_OPTIONS.period,
  };
}

export function totpCounter(timestamp: number, period = DEFAULT_OPTIONS.period): number {
  return Math.floor(timestamp / 1000 / period);
}

export function totpSecondsRemaining(timestamp: number, period = DEFAULT_OPTIONS.period): number {
  const seconds = Math.floor(timestamp / 1000);
  const elapsed = ((seconds % period) + period) % period;
  return period - elapsed;
}

function decodeBase32Secret(input: string): Uint8Array {
  const compact = input.trim().toUpperCase().replace(/[\s-]+/g, "");
  const unpadded = compact.replace(/=+$/, "");
  if (
    unpadded.length === 0 ||
    unpadded.length > MAX_SECRET_LENGTH ||
    !/^[A-Z2-7]+$/.test(unpadded)
  ) {
    throw new TotpError("Секрет TOTP должен быть в формате Base32");
  }
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of unpadded) {
    const index = BASE32_ALPHABET.indexOf(char);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) throw new TotpError("Секрет TOTP должен быть в формате Base32");
  return new Uint8Array(bytes);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Generates an RFC 6238 TOTP code with Web Crypto in the current runtime.
 * The secret stays in browser memory and is never sent to the server.
 */
export async function generateTotpCode(input: GenerateTotpInput): Promise<string> {
  if (typeof input.secret !== "string" || input.secret.trim().length === 0) {
    throw new TotpError("Не указан секрет TOTP");
  }
  const algorithmInput = input.algorithm ?? DEFAULT_OPTIONS.algorithm;
  const algorithm = typeof algorithmInput === "string" ? algorithmInput.trim().toUpperCase() : "";
  if (!isTotpAlgorithm(algorithm)) throw new TotpError("Неподдерживаемый алгоритм TOTP");
  const digits = input.digits ?? DEFAULT_OPTIONS.digits;
  if (!Number.isInteger(digits) || digits < MIN_DIGITS || digits > MAX_DIGITS) {
    throw new TotpError("Некорректная длина кода TOTP");
  }
  const period = input.period ?? DEFAULT_OPTIONS.period;
  if (!Number.isInteger(period) || period < 1 || period > MAX_PERIOD_SECONDS) {
    throw new TotpError("Некорректный период TOTP");
  }
  const timestamp = input.timestamp ?? Date.now();
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    throw new TotpError("Некорректное время для TOTP");
  }
  const counter = totpCounter(timestamp, period);
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new TotpError("Некорректное время для TOTP");
  }

  const key = decodeBase32Secret(input.secret);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new TotpError("Криптография браузера недоступна");

  const hmacKey = await subtle.importKey(
    "raw",
    toArrayBuffer(key),
    { name: "HMAC", hash: HASH_NAMES[algorithm] },
    false,
    ["sign"],
  );
  const counterBytes = new ArrayBuffer(8);
  new DataView(counterBytes).setBigUint64(0, BigInt(counter), false);
  const signature = new Uint8Array(await subtle.sign("HMAC", hmacKey, counterBytes));
  const offset = signature[signature.length - 1]! & 0x0f;
  const binary =
    ((signature[offset]! & 0x7f) << 24) |
    (signature[offset + 1]! << 16) |
    (signature[offset + 2]! << 8) |
    signature[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, "0");
}
