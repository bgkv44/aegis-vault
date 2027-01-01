import { describe, expect, it } from "vitest";
import {
  TotpError,
  generateTotpCode,
  normalizeTotpOptions,
  totpCounter,
  totpSecondsRemaining,
  type TotpAlgorithm,
} from "@/lib/totp";

const SECRETS: Record<TotpAlgorithm, string> = {
  SHA1: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  SHA256: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA",
  SHA512:
    "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA",
};

// RFC 6238, Appendix B (8 digits).
const RFC_VECTORS: Array<{ time: number; codes: Record<TotpAlgorithm, string> }> = [
  { time: 59, codes: { SHA1: "94287082", SHA256: "46119246", SHA512: "90693936" } },
  { time: 1111111109, codes: { SHA1: "07081804", SHA256: "68084774", SHA512: "25091201" } },
  { time: 1111111111, codes: { SHA1: "14050471", SHA256: "67062674", SHA512: "99943326" } },
  { time: 1234567890, codes: { SHA1: "89005924", SHA256: "91819424", SHA512: "93441116" } },
  { time: 2000000000, codes: { SHA1: "69279037", SHA256: "90698825", SHA512: "38618901" } },
  { time: 20000000000, codes: { SHA1: "65353130", SHA256: "77737706", SHA512: "47863826" } },
];

describe("TOTP generator", () => {
  it("matches RFC 6238 vectors for SHA1, SHA256 and SHA512", async () => {
    for (const vector of RFC_VECTORS) {
      for (const algorithm of ["SHA1", "SHA256", "SHA512"] as const) {
        await expect(
          generateTotpCode({
            secret: SECRETS[algorithm],
            algorithm,
            digits: 8,
            period: 30,
            timestamp: vector.time * 1000,
          }),
        ).resolves.toBe(vector.codes[algorithm]);
      }
    }
  });

  it("uses 6 digits and a 30-second period by default", async () => {
    await expect(
      generateTotpCode({ secret: SECRETS.SHA1, timestamp: 59_000 }),
    ).resolves.toBe("287082");
  });

  it("supports a custom period", async () => {
    await expect(
      generateTotpCode({ secret: SECRETS.SHA1, digits: 8, period: 60, timestamp: 59_000 }),
    ).resolves.toBe("84755224");
    await expect(
      generateTotpCode({ secret: SECRETS.SHA1, digits: 8, period: 60, timestamp: 60_000 }),
    ).resolves.toBe("94287082");
  });

  it("accepts lowercase, spaces, hyphens and trailing Base32 padding", async () => {
    await expect(
      generateTotpCode({
        secret: "gezd gnbv-gy3t qojq gezd gnbv gy3t qojq====",
        digits: 8,
        timestamp: 59_000,
      }),
    ).resolves.toBe("94287082");
  });

  it("normalizes item options and falls back to safe defaults", () => {
    expect(normalizeTotpOptions({ algorithm: "sha256", digits: "8", period: "60" })).toEqual({
      algorithm: "SHA256",
      digits: 8,
      period: 60,
    });
    expect(normalizeTotpOptions({ algorithm: "MD5", digits: "5", period: "0" })).toEqual({
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });
    expect(normalizeTotpOptions()).toEqual({ algorithm: "SHA1", digits: 6, period: 30 });
  });

  it("calculates the counter and time remaining at period boundaries", () => {
    expect(totpCounter(59_999, 30)).toBe(1);
    expect(totpCounter(60_000, 30)).toBe(2);
    expect(totpSecondsRemaining(0, 30)).toBe(30);
    expect(totpSecondsRemaining(59_999, 30)).toBe(1);
    expect(totpSecondsRemaining(60_000, 30)).toBe(30);
    expect(totpSecondsRemaining(31_000, 30)).toBe(29);
  });

  it("rejects invalid secrets and parameters without echoing the secret", async () => {
    const secret = "not base32!";
    const invalidInputs = [
      { secret: "" },
      { secret: "======" },
      { secret },
      { secret: SECRETS.SHA1, algorithm: "MD5" },
      { secret: SECRETS.SHA1, digits: 5 },
      { secret: SECRETS.SHA1, digits: 11 },
      { secret: SECRETS.SHA1, period: 0 },
      { secret: SECRETS.SHA1, period: 3601 },
      { secret: SECRETS.SHA1, timestamp: -1 },
      { secret: SECRETS.SHA1, timestamp: Number.NaN },
    ];
    for (const input of invalidInputs) {
      await expect(generateTotpCode(input)).rejects.toBeInstanceOf(TotpError);
    }
    await expect(generateTotpCode({ secret })).rejects.not.toThrow(secret);
  });
});
