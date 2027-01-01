import { CRYPTO_VERSION, DEVICE_CHALLENGE_PURPOSE } from "@/lib/crypto/constants";

export type DeviceChallengePayload = {
  challengeId: string;
  challenge: string;
  userId: string;
  deviceId: string;
  sessionId: string;
  purpose: typeof DEVICE_CHALLENGE_PURPOSE;
  origin: string;
};

/** Canonical message signed by the trusted device's ECDSA P-256 key. */
export function deviceChallengeMessage(input: DeviceChallengePayload): string {
  return [
    `aegis:${CRYPTO_VERSION}:device-auth`,
    input.purpose,
    input.userId,
    input.deviceId,
    input.sessionId,
    input.origin,
    input.challengeId,
    input.challenge,
  ].join(":");
}
