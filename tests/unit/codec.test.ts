import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, base64ToBytes, bytesToBase64, EncodingError } from "@/lib/crypto/codec";

describe("encoding", () => {
  it("round-trips base64", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const encoded = bytesToBase64(bytes);
    expect(encoded).toBe("AAEC+vv8/f7/");
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(bytes));
  });

  it("rejects malformed base64", () => {
    expect(() => base64ToBytes("not base64!!")).toThrow(EncodingError);
    expect(() => base64ToBytes("")).toThrow(EncodingError);
  });

  it("round-trips base32 without ambiguous characters", () => {
    const bytes = new Uint8Array(35);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 37) % 256;
    const encoded = base32Encode(bytes);
    expect(encoded).not.toMatch(/[01IO]/);
    expect(Array.from(base32Decode(encoded))).toEqual(Array.from(bytes));
  });

  it("accepts grouped lowercase recovery keys", () => {
    const raw = new Uint8Array([1, 2, 3, 4, 5]);
    const encoded = base32Encode(raw);
    const grouped = encoded.toLowerCase().match(/.{1,4}/g)!.join("-");
    expect(Array.from(base32Decode(grouped))).toEqual([1, 2, 3, 4, 5]);
  });

  it("rejects invalid base32 keys", () => {
    expect(() => base32Decode("OOO0")).toThrow(EncodingError);
    expect(() => base32Decode("ABCDE")).toThrow(EncodingError);
  });
});
