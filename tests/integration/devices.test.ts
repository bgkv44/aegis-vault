import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  auditLog,
  trustedDevice,
  trustedDeviceChallenge,
  trustedDeviceEnvelope,
  trustedDeviceSession,
} from "@/lib/db/schema";
import { createDeviceIdentity, signDeviceChallenge, unwrapVaultKeyFromDevice } from "@/lib/crypto/device";
import { DEVICE_CHALLENGE_PURPOSE } from "@/lib/crypto/constants";
import { deviceChallengeMessage } from "@/lib/device-auth";
import { computeVaultKeyVerifier, wrapVaultKey } from "@/lib/crypto/vault";
import {
  TEST_LOGIN_PASSWORD,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  testHeaders,
  type ActivatedDevice,
  type ActivatedUser,
} from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

import { GET as listDevicesRoute, POST as enrollDeviceRoute } from "@/app/api/account/devices/route";
import { PATCH as renameDeviceRoute } from "@/app/api/account/devices/[id]/route";
import { POST as disableDeviceRoute } from "@/app/api/account/devices/[id]/disable/route";
import { POST as revokeDeviceRoute } from "@/app/api/account/devices/[id]/revoke/route";
import { POST as challengeRoute } from "@/app/api/account/devices/[id]/challenge/route";
import { POST as verifyRoute } from "@/app/api/account/devices/[id]/verify/route";
import { GET as adminDevicesRoute } from "@/app/api/admin/users/[id]/devices/route";
import { GET as envelopesRoute } from "@/app/api/vault/envelopes/route";
import { POST as masterChangeRoute } from "@/app/api/vault/master-password/change/route";

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const NEW_MASTER_PASSWORD = "New-Master-Password-2026!";

let admin: ActivatedUser;
let alice: ActivatedUser;
let bob: ActivatedUser;
let adminHeaders: Headers;
let aliceHeaders: Headers;
let aliceSecondHeaders: Headers;
let bobHeaders: Headers;

type EnrolledIdentity = ActivatedDevice & {
  unlockKey: CryptoKey;
  signingKey: CryptoKey;
  deviceId: string;
  algorithm: "ECDSA-P256-SHA256";
  envelope: { ciphertext: string; nonce: string; algorithm: "AES-256-GCM"; keyVersion: number };
};

function identityFor(user: ActivatedUser, name = "Test browser"): Promise<Awaited<ReturnType<typeof createDeviceIdentity>>> {
  return createDeviceIdentity({
    userId: user.userId,
    vaultId: user.vaultId,
    keyVersion: 1,
    vaultKey: user.vaultKey,
    name,
  });
}

async function enrollViaApi(
  user: ActivatedUser,
  headers: Headers,
  name = "Test browser",
): Promise<EnrolledIdentity> {
  const identity = await identityFor(user, name);
  const response = await readResponse<{ device: { id: string; status: string } }>(
    await enrollDeviceRoute(
      apiRequest("/api/account/devices", {
        headers,
        body: {
          deviceId: identity.deviceId,
          name: identity.name,
          publicKey: identity.publicKey,
          algorithm: identity.algorithm,
          envelope: identity.envelope,
        },
      }),
    ),
  );
  expect(response.status).toBe(201);
  expect(response.body.device.id).toBe(identity.deviceId);
  expect(response.body.device.status).toBe("active");
  return {
    id: identity.deviceId,
    deviceId: identity.deviceId,
    name: identity.name,
    publicKey: identity.publicKey,
    algorithm: identity.algorithm,
    envelope: identity.envelope,
    signingKey: identity.signingKey,
    unlockKey: identity.unlockKey,
  };
}

async function createChallenge(deviceId: string, headers: Headers) {
  const response = await readResponse<{
    challengeId: string;
    challenge: string;
    expiresAt: string;
    origin: string;
    purpose: "auto_unlock";
    sessionId: string;
  }>(
    await challengeRoute(
      apiRequest(`/api/account/devices/${deviceId}/challenge`, {
        headers,
        body: { purpose: DEVICE_CHALLENGE_PURPOSE },
      }),
      params(deviceId),
    ),
  );
  expect(response.status).toBe(200);
  return response.body;
}

async function signChallenge(
  identity: { signingKey: CryptoKey },
  userId: string,
  deviceId: string,
  challenge: { challengeId: string; challenge: string; sessionId: string; origin: string },
) {
  const message = deviceChallengeMessage({
    challengeId: challenge.challengeId,
    challenge: challenge.challenge,
    userId,
    deviceId,
    sessionId: challenge.sessionId,
    purpose: DEVICE_CHALLENGE_PURPOSE,
    origin: challenge.origin,
  });
  return {
    challengeId: challenge.challengeId,
    challenge: challenge.challenge,
    signature: await signDeviceChallenge(identity.signingKey, message),
  };
}

async function verify(deviceId: string, headers: Headers, body: unknown) {
  return readResponse<{
    deviceId: string;
    vaultId: string;
    envelope: { ciphertext: string; nonce: string; algorithm: "AES-256-GCM"; keyVersion: number };
  }>(
    await verifyRoute(
      apiRequest(`/api/account/devices/${deviceId}/verify`, { headers, body }),
      params(deviceId),
    ),
  );
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  bob = await createActiveUser(admin.userId, "bob");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
  aliceSecondHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
  bobHeaders = (await loginAs("bob", TEST_LOGIN_PASSWORD)).headers;
});

describe("trusted devices and automatic vault unlock", () => {
  it("enrolls a device at activation only when requested and stores only public metadata and ciphertext", async () => {
    const carol = await createActiveUser(admin.userId, "carol", { withTrustedDevice: true });
    const dave = await createActiveUser(admin.userId, "dave");

    const devices = await getDb().select().from(trustedDevice).where(eq(trustedDevice.userId, carol.userId));
    const daveDevices = await getDb().select().from(trustedDevice).where(eq(trustedDevice.userId, dave.userId));
    expect(devices).toHaveLength(1);
    expect(daveDevices).toHaveLength(0);
    expect(devices[0]!.status).toBe("active");
    expect(devices[0]!.algorithm).toBe("ECDSA-P256-SHA256");
    expect(devices[0]!.publicKey).toBe(carol.device!.publicKey);
    expect(devices[0]!.browser).toBeTruthy();
    expect(devices[0]!.os).toBeTruthy();

    const envelopes = await getDb()
      .select()
      .from(trustedDeviceEnvelope)
      .where(eq(trustedDeviceEnvelope.deviceId, carol.device!.id));
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]!.algorithm).toBe("AES-256-GCM");
    expect(envelopes[0]!.keyVersion).toBe(1);
    expect(envelopes[0]!.ciphertext).toMatch(/^[A-Za-z0-9+/]{64}$/);
    expect(envelopes[0]!.nonce).toMatch(/^[A-Za-z0-9+/]{16}$/);

    const audit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, carol.userId), eq(auditLog.action, "device.enrolled")));
    expect(audit.length).toBeGreaterThanOrEqual(1);

    const adminView = await readResponse<{ devices: Array<Record<string, unknown>> }>(
      await adminDevicesRoute(
        apiRequest(`/api/admin/users/${carol.userId}/devices`, { headers: adminHeaders }),
        params(carol.userId),
      ),
    );
    expect(adminView.status).toBe(200);
    expect(adminView.body.devices).toHaveLength(1);
    expect(adminView.body.devices[0]).not.toHaveProperty("publicKey");
    expect(adminView.body.devices[0]).not.toHaveProperty("ciphertext");
    expect(JSON.stringify(adminView.body)).not.toContain("ciphertext");
    expect(JSON.stringify(adminView.body)).not.toContain("publicKey");

    const forbidden = await adminDevicesRoute(
      apiRequest(`/api/admin/users/${carol.userId}/devices`, { headers: bobHeaders }),
      params(carol.userId),
    );
    expect(forbidden.status).toBe(403);
  });

  it("verifies a one-time challenge, returns the device envelope and rejects replay, expiry, bad signatures and cross-account access", async () => {
    const identity = await enrollViaApi(alice, aliceHeaders);
    const challenge = await createChallenge(identity.id, aliceHeaders);
    expect(challenge.challenge).toHaveLength(43);
    expect(challenge.purpose).toBe(DEVICE_CHALLENGE_PURPOSE);
    expect(challenge.origin).toBe("http://127.0.0.1:3000");
    expect(challenge.sessionId).toBeTruthy();
    const ttl = new Date(challenge.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(61_000);

    const payload = await signChallenge(identity, alice.userId, identity.id, challenge);
    const verified = await verify(identity.id, aliceHeaders, payload);
    expect(verified.status).toBe(200);
    expect(verified.body.deviceId).toBe(identity.id);
    expect(verified.body.vaultId).toBe(alice.vaultId);
    expect(verified.body.envelope.algorithm).toBe("AES-256-GCM");
    expect(verified.body.envelope.keyVersion).toBe(1);
    expect(JSON.stringify(verified.body)).not.toContain("vaultKey");

    const unwrapped = await unwrapVaultKeyFromDevice({
      envelope: verified.body.envelope,
      unlockKey: identity.unlockKey,
      userId: alice.userId,
      vaultId: alice.vaultId,
      deviceId: identity.id,
    });
    expect(Array.from(unwrapped)).toEqual(Array.from(alice.vaultKey));

    const storedDevice = (
      await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, identity.id))
    )[0]!;
    expect(storedDevice.lastVerifiedAt).not.toBeNull();
    const verifiedAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "device.auto_unlock_verified")));
    expect(verifiedAudit.length).toBeGreaterThanOrEqual(1);

    // Replay of the same signed challenge is rejected.
    const replay = await verify(identity.id, aliceHeaders, payload);
    expect(replay.status).toBe(400);

    // Invalid signature.
    const badChallenge = await createChallenge(identity.id, aliceHeaders);
    const badPayload = await signChallenge(identity, alice.userId, identity.id, badChallenge);
    const invalid = await verify(identity.id, aliceHeaders, { ...badPayload, signature: "A".repeat(86) });
    expect(invalid.status).toBe(400);
    const failedAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "device.verification_failed")));
    expect(failedAudit.length).toBeGreaterThanOrEqual(1);

    // Expired challenge.
    const expiring = await createChallenge(identity.id, aliceHeaders);
    const expiringPayload = await signChallenge(identity, alice.userId, identity.id, expiring);
    await getDb()
      .update(trustedDeviceChallenge)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(trustedDeviceChallenge.id, expiring.challengeId));
    expect((await verify(identity.id, aliceHeaders, expiringPayload)).status).toBe(400);

    // Challenge is bound to the session that requested it.
    const sessionBound = await createChallenge(identity.id, aliceHeaders);
    const sessionBoundPayload = await signChallenge(identity, alice.userId, identity.id, sessionBound);
    expect((await verify(identity.id, aliceSecondHeaders, sessionBoundPayload)).status).toBe(400);
    expect((await verify(identity.id, aliceHeaders, sessionBoundPayload)).status).toBe(200);

    // Another account cannot use Alice's device ID, even with a matching User-Agent header.
    const spoofed = new Headers(bobHeaders);
    spoofed.set("user-agent", aliceHeaders.get("user-agent") ?? "");
    expect(
      (
        await challengeRoute(
          apiRequest(`/api/account/devices/${identity.id}/challenge`, {
            headers: spoofed,
            body: { purpose: DEVICE_CHALLENGE_PURPOSE },
          }),
          params(identity.id),
        )
      ).status,
    ).toBe(404);
  });

  it("atomically consumes a challenge when two verification requests race", async () => {
    const identity = await enrollViaApi(alice, aliceHeaders);
    const challenge = await createChallenge(identity.id, aliceHeaders);
    const payload = await signChallenge(identity, alice.userId, identity.id, challenge);
    const [first, second] = await Promise.all([
      verify(identity.id, aliceHeaders, payload),
      verify(identity.id, aliceHeaders, payload),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([200, 400]);
    const row = (
      await getDb()
        .select()
        .from(trustedDeviceChallenge)
        .where(eq(trustedDeviceChallenge.id, challenge.challengeId))
    )[0]!;
    expect(row.consumedAt).not.toBeNull();
  });

  it("keeps concurrent enrollment and revocation consistent", async () => {
    // Two simultaneous registrations with the same device ID: exactly one succeeds.
    const racedIdentity = await identityFor(alice, "Concurrent enrollment");
    const raceBody = {
      deviceId: racedIdentity.deviceId,
      name: racedIdentity.name,
      publicKey: racedIdentity.publicKey,
      algorithm: racedIdentity.algorithm,
      envelope: racedIdentity.envelope,
    };
    const [enrollA, enrollB] = await Promise.all([
      readResponse(await enrollDeviceRoute(apiRequest("/api/account/devices", { headers: aliceHeaders, body: raceBody }))),
      readResponse(await enrollDeviceRoute(apiRequest("/api/account/devices", { headers: aliceHeaders, body: raceBody }))),
    ]);
    expect([enrollA.status, enrollB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    expect(
      (await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, racedIdentity.deviceId))),
    ).toHaveLength(1);
    expect(
      (await getDb()
        .select()
        .from(trustedDeviceEnvelope)
        .where(eq(trustedDeviceEnvelope.deviceId, racedIdentity.deviceId))),
    ).toHaveLength(1);
    expect(
      (await getDb()
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "device.enrolled")))),
    ).toHaveLength(1);

    // A concurrent re-registration of a device being revoked cannot resurrect it or leave an envelope.
    const revokingDevice = await enrollViaApi(alice, aliceHeaders, "Revoke race");
    const [revokeRace, reEnrollRace] = await Promise.all([
      readResponse(
        await revokeDeviceRoute(
          apiRequest(`/api/account/devices/${revokingDevice.id}/revoke`, { method: "POST", headers: aliceHeaders }),
          params(revokingDevice.id),
        ),
      ),
      readResponse(
        await enrollDeviceRoute(
          apiRequest("/api/account/devices", {
            headers: aliceHeaders,
            body: {
              deviceId: revokingDevice.id,
              name: revokingDevice.name,
              publicKey: revokingDevice.publicKey,
              algorithm: revokingDevice.algorithm,
              envelope: revokingDevice.envelope,
            },
          }),
        ),
      ),
    ]);
    expect(revokeRace.status).toBe(200);
    expect(reEnrollRace.status).toBe(409);
    const revokedRow = (
      await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, revokingDevice.id))
    )[0]!;
    expect(revokedRow.status).toBe("revoked");
    expect(
      (await getDb().select().from(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, revokingDevice.id))),
    ).toHaveLength(0);

    // A concurrent verification and revocation either returns the envelope before revocation or fails;
    // after both finish, no envelope, challenge or session link remains for the revoked device.
    const verifyingDevice = await enrollViaApi(alice, aliceHeaders, "Verify race");
    const verifyRaceChallenge = await createChallenge(verifyingDevice.id, aliceHeaders);
    const verifyRacePayload = await signChallenge(verifyingDevice, alice.userId, verifyingDevice.id, verifyRaceChallenge);
    const [verifyRace, revokeDuringVerify] = await Promise.all([
      verify(verifyingDevice.id, aliceHeaders, verifyRacePayload),
      readResponse(
        await revokeDeviceRoute(
          apiRequest(`/api/account/devices/${verifyingDevice.id}/revoke`, { method: "POST", headers: aliceHeaders }),
          params(verifyingDevice.id),
        ),
      ),
    ]);
    expect(revokeDuringVerify.status).toBe(200);
    expect([200, 403]).toContain(verifyRace.status);
    const verifyRaceRow = (
      await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, verifyingDevice.id))
    )[0]!;
    expect(verifyRaceRow.status).toBe("revoked");
    expect(
      (await getDb().select().from(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, verifyingDevice.id))),
    ).toHaveLength(0);
    expect(
      (await getDb().select().from(trustedDeviceChallenge).where(eq(trustedDeviceChallenge.deviceId, verifyingDevice.id))),
    ).toHaveLength(0);
    expect(
      (await getDb().select().from(trustedDeviceSession).where(eq(trustedDeviceSession.deviceId, verifyingDevice.id))),
    ).toHaveLength(0);

    // Concurrent disable and revocation both converge to revoked with no leftover envelope.
    const disablingDevice = await enrollViaApi(alice, aliceHeaders, "Disable race");
    const [disableRace, revokeRace2] = await Promise.all([
      readResponse(
        await disableDeviceRoute(
          apiRequest(`/api/account/devices/${disablingDevice.id}/disable`, { method: "POST", headers: aliceHeaders }),
          params(disablingDevice.id),
        ),
      ),
      readResponse(
        await revokeDeviceRoute(
          apiRequest(`/api/account/devices/${disablingDevice.id}/revoke`, { method: "POST", headers: aliceHeaders }),
          params(disablingDevice.id),
        ),
      ),
    ]);
    expect(revokeRace2.status).toBe(200);
    expect([200, 409]).toContain(disableRace.status);
    const disableRaceRow = (
      await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, disablingDevice.id))
    )[0]!;
    expect(disableRaceRow.status).toBe("revoked");
    expect(
      (await getDb().select().from(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, disablingDevice.id))),
    ).toHaveLength(0);
  });

  it("renames, disables and revokes devices; revocation invalidates linked sessions and blocks envelopes", async () => {
    const first = await enrollViaApi(alice, aliceHeaders, "First browser");
    const second = await enrollViaApi(alice, aliceHeaders, "Second browser");

    // Link Alice's second session to the first device through a real verification.
    const secondSessionChallenge = await createChallenge(first.id, aliceSecondHeaders);
    const secondSessionPayload = await signChallenge(first, alice.userId, first.id, secondSessionChallenge);
    expect((await verify(first.id, aliceSecondHeaders, secondSessionPayload)).status).toBe(200);

    const renamed = await readResponse<{ device: { name: string } }>(
      await renameDeviceRoute(
        apiRequest(`/api/account/devices/${first.id}`, {
          method: "PATCH",
          headers: aliceHeaders,
          body: { name: "Work laptop" },
        }),
        params(first.id),
      ),
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.device.name).toBe("Work laptop");
    expect((await renameDeviceRoute(
      apiRequest(`/api/account/devices/${first.id}`, {
        method: "PATCH",
        headers: bobHeaders,
        body: { name: "Stolen" },
      }),
      params(first.id),
    )).status).toBe(404);

    const disabled = await readResponse<{ device: { status: string } }>(
      await disableDeviceRoute(
        apiRequest(`/api/account/devices/${second.id}/disable`, { method: "POST", headers: aliceHeaders }),
        params(second.id),
      ),
    );
    expect(disabled.status).toBe(200);
    expect(disabled.body.device.status).toBe("disabled");
    expect(
      (await getDb().select().from(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, second.id))).length,
    ).toBe(0);
    expect(
      (await challengeRoute(
        apiRequest(`/api/account/devices/${second.id}/challenge`, {
          headers: aliceHeaders,
          body: { purpose: DEVICE_CHALLENGE_PURPOSE },
        }),
        params(second.id),
      )).status,
    ).toBe(403);
    // Disabling automatic unlock does not revoke ordinary account sessions.
    expect((await listDevicesRoute(apiRequest("/api/account/devices", { headers: aliceHeaders }))).status).toBe(200);

    const revoked = await readResponse<{ device: { status: string }; revokedSessions: number }>(
      await revokeDeviceRoute(
        apiRequest(`/api/account/devices/${first.id}/revoke`, { method: "POST", headers: aliceHeaders }),
        params(first.id),
      ),
    );
    expect(revoked.status).toBe(200);
    expect(revoked.body.device.status).toBe("revoked");
    expect(revoked.body.revokedSessions).toBeGreaterThanOrEqual(1);

    // The other session that verified this device was invalidated; the current one stays valid.
    expect((await envelopesRoute(apiRequest("/api/vault/envelopes", { headers: aliceSecondHeaders }))).status).toBe(401);
    expect((await envelopesRoute(apiRequest("/api/vault/envelopes", { headers: aliceHeaders }))).status).toBe(200);

    const stored = (await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, first.id)))[0]!;
    expect(stored.status).toBe("revoked");
    expect(stored.revokedAt).not.toBeNull();
    expect(
      (await getDb().select().from(trustedDeviceEnvelope).where(eq(trustedDeviceEnvelope.deviceId, first.id))).length,
    ).toBe(0);
    expect(
      (await getDb().select().from(trustedDeviceSession).where(eq(trustedDeviceSession.deviceId, first.id))).length,
    ).toBe(0);
    expect(
      (await challengeRoute(
        apiRequest(`/api/account/devices/${first.id}/challenge`, {
          headers: aliceHeaders,
          body: { purpose: DEVICE_CHALLENGE_PURPOSE },
        }),
        params(first.id),
      )).status,
    ).toBe(403);
  });

  it("keeps trusted devices working after a normal master-password change", async () => {
    const carol = await createActiveUser(admin.userId, "carol", { withTrustedDevice: true });
    const carolHeaders = (await loginAs("carol", TEST_LOGIN_PASSWORD)).headers;
    const newEnvelope = await wrapVaultKey(carol.vaultKey, NEW_MASTER_PASSWORD, carol.vaultId);
    const changed = await readResponse<{ ok: boolean; keyVersion: number }>(
      await masterChangeRoute(
        apiRequest("/api/vault/master-password/change", {
          headers: carolHeaders,
          body: {
            masterEnvelope: newEnvelope,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: await computeVaultKeyVerifier(carol.vaultKey, carol.vaultId),
          },
        }),
      ),
    );
    expect(changed.status).toBe(200);
    expect(changed.body.keyVersion).toBe(2);

    const stored = (await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, carol.device!.id)))[0]!;
    expect(stored.status).toBe("active");
    const challenge = await createChallenge(carol.device!.id, carolHeaders);
    const payload = await signChallenge(carol.device!, carol.userId, carol.device!.id, challenge);
    const verified = await verify(carol.device!.id, carolHeaders, payload);
    expect(verified.status).toBe(200);
    expect(verified.body.envelope.keyVersion).toBe(1);
    const unwrapped = await unwrapVaultKeyFromDevice({
      envelope: verified.body.envelope,
      unlockKey: carol.device!.unlockKey,
      userId: carol.userId,
      vaultId: carol.vaultId,
      deviceId: carol.device!.id,
    });
    expect(Array.from(unwrapped)).toEqual(Array.from(carol.vaultKey));
  });

  it("rejects invalid enrollment payloads, duplicate device IDs, missing CSRF and foreign devices", async () => {
    expect((await listDevicesRoute(apiRequest("/api/account/devices"))).status).toBe(401);

    const identity = await identityFor(alice);
    const noOrigin = new Headers(aliceHeaders);
    noOrigin.delete("origin");
    noOrigin.set("content-type", "application/json");
    const csrfRequest = new Request("http://127.0.0.1:3000/api/account/devices", {
      method: "POST",
      headers: noOrigin,
      body: JSON.stringify({
        deviceId: identity.deviceId,
        name: identity.name,
        publicKey: identity.publicKey,
        algorithm: identity.algorithm,
        envelope: identity.envelope,
      }),
    });
    const csrfResponse = await readResponse(await enrollDeviceRoute(csrfRequest));
    expect(csrfResponse.status).toBe(403);
    expect(errorCode(csrfResponse.body)).toBe("CSRF_REJECTED");

    const malformed = await readResponse(
      await enrollDeviceRoute(
        apiRequest("/api/account/devices", {
          headers: aliceHeaders,
          body: {
            deviceId: identity.deviceId,
            publicKey: identity.publicKey,
            algorithm: identity.algorithm,
            envelope: { ...identity.envelope, nonce: "AAAA" },
          },
        }),
      ),
    );
    expect(malformed.status).toBe(400);
    expect(errorCode(malformed.body)).toBe("VALIDATION_ERROR");

    const enrolled = await readResponse(
      await enrollDeviceRoute(
        apiRequest("/api/account/devices", {
          headers: aliceHeaders,
          body: {
            deviceId: identity.deviceId,
            name: identity.name,
            publicKey: identity.publicKey,
            algorithm: identity.algorithm,
            envelope: identity.envelope,
          },
        }),
      ),
    );
    expect(enrolled.status).toBe(201);
    const duplicate = await readResponse(
      await enrollDeviceRoute(
        apiRequest("/api/account/devices", {
          headers: aliceHeaders,
          body: {
            deviceId: identity.deviceId,
            name: identity.name,
            publicKey: identity.publicKey,
            algorithm: identity.algorithm,
            envelope: identity.envelope,
          },
        }),
      ),
    );
    expect(duplicate.status).toBe(409);

    const list = await readResponse<{ devices: Array<Record<string, unknown>> }>(
      await listDevicesRoute(apiRequest("/api/account/devices", { headers: aliceHeaders })),
    );
    expect(list.status).toBe(200);
    expect(list.body.devices).toHaveLength(1);
    expect(list.body.devices[0]).not.toHaveProperty("publicKey");
    expect(list.body.devices[0]).not.toHaveProperty("ciphertext");
    expect(list.body.devices[0]).not.toHaveProperty("nonce");

    expect(
      (await disableDeviceRoute(
        apiRequest(`/api/account/devices/${identity.deviceId}/disable`, { method: "POST", headers: bobHeaders }),
        params(identity.deviceId),
      )).status,
    ).toBe(404);
    expect(
      (await revokeDeviceRoute(
        apiRequest(`/api/account/devices/${identity.deviceId}/revoke`, { method: "POST", headers: bobHeaders }),
        params(identity.deviceId),
      )).status,
    ).toBe(404);
  });
});

