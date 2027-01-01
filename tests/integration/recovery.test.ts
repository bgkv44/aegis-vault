import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  auditLog,
  recoveryKeyMetadata,
  trustedDevice,
  trustedDeviceEnvelope,
  vault,
  vaultItem,
  vaultKeyEnvelope,
  vaultRecoveryRequest,
} from "@/lib/db/schema";
import { getRedis } from "@/lib/redis";
import { dataAad, DEVICE_CHALLENGE_PURPOSE } from "@/lib/crypto/constants";
import { createDeviceIdentity } from "@/lib/crypto/device";
import {
  computeVaultKeyVerifier,
  decryptJson,
  encryptJson,
  unwrapVaultKey,
  unwrapVaultKeyWithRecovery,
  wrapVaultKey,
} from "@/lib/crypto/vault";
import { createItem } from "@/lib/services/items";
import { getVaultEnvelopes } from "@/lib/services/vault";
import type { VaultItemPayload } from "@/lib/types";
import {
  TEST_LOGIN_PASSWORD,
  TEST_MASTER_PASSWORD,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  testHeaders,
  type ActivatedUser,
} from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

import { GET as adminStatusRoute, POST as adminInitiateRoute } from "@/app/api/admin/users/[id]/recovery/route";
import { GET as adminRequestRoute } from "@/app/api/admin/recovery/[id]/route";
import { POST as adminCancelRoute } from "@/app/api/admin/recovery/[id]/cancel/route";
import { GET as pendingRoute } from "@/app/api/vault/recovery/pending/route";
import { POST as confirmRoute } from "@/app/api/vault/recovery/[id]/confirm/route";
import { POST as completeRoute } from "@/app/api/vault/recovery/[id]/complete/route";
import { POST as userCancelRoute } from "@/app/api/vault/recovery/[id]/cancel/route";
import { POST as masterChangeRoute } from "@/app/api/vault/master-password/change/route";
import { POST as enrollDeviceRoute } from "@/app/api/account/devices/route";
import { POST as deviceChallengeRoute } from "@/app/api/account/devices/[id]/challenge/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const NEW_MASTER_PASSWORD = "Recovered-Master-Password-2026!";

let admin: ActivatedUser;
let alice: ActivatedUser;
let bob: ActivatedUser;
let adminHeaders: Headers;
let aliceHeaders: Headers;
let aliceSecondHeaders: Headers;
let bobHeaders: Headers;
let itemId: string;
let itemPayload: VaultItemPayload;

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  bob = await createActiveUser(admin.userId, "bob");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
  aliceSecondHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
  bobHeaders = (await loginAs("bob", TEST_LOGIN_PASSWORD)).headers;

  itemId = randomUUID();
  itemPayload = {
    schemaVersion: 2,
    type: "login",
    title: "Existing bank login",
    description: "",
    typeSpecificData: {
      url: "https://bank.example",
      username: "alice",
      email: "",
      password: "EXISTING-SECRET-VALUE",
      phone: "",
      totpSecret: "",
      recoveryCodes: "",
    },
    customFields: [],
  };
  await createItem(alice.userId, {
    id: itemId,
    categoryId: null,
    payload: await encryptJson(itemPayload, alice.vaultKey, dataAad("item", alice.userId, itemId)),
    tags: [],
  });
});

async function initiate(): Promise<{ status: number; body: { request?: { id: string; status: string } } }> {
  const response = await adminInitiateRoute(
    apiRequest(`/api/admin/users/${alice.userId}/recovery`, {
      headers: adminHeaders,
      body: { adminPassword: TEST_LOGIN_PASSWORD },
    }),
    ctx(alice.userId),
  );
  return readResponse(response);
}

async function issueToken(): Promise<{ requestId: string; token: string }> {
  const response = await readResponse<{
    request: { id: string; token?: string; status: string };
  }>(await pendingRoute(apiRequest("/api/vault/recovery/pending?issue=1", { headers: aliceHeaders })));
  expect(response.status).toBe(200);
  expect(response.body.request?.token).toBeTruthy();
  return { requestId: response.body.request!.id, token: response.body.request!.token! };
}

async function confirm(requestId: string, token: string): Promise<void> {
  const response = await confirmRoute(
    apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
      headers: aliceHeaders,
      body: { token, loginPassword: TEST_LOGIN_PASSWORD },
    }),
    ctx(requestId),
  );
  expect(response.status).toBe(200);
}

async function complete(params: {
  requestId: string;
  masterEnvelope: Awaited<ReturnType<typeof wrapVaultKey>>;
  expectedKeyVersion?: number;
  headers?: Headers;
}): Promise<Response> {
  return completeRoute(
    apiRequest(`/api/vault/recovery/${params.requestId}/complete`, {
      headers: params.headers ?? aliceHeaders,
      body: {
        masterEnvelope: params.masterEnvelope,
        expectedKeyVersion: params.expectedKeyVersion ?? 1,
      },
    }),
    ctx(params.requestId),
  );
}

describe("admin-assisted vault recovery", () => {
  it("restores the existing encrypted vault, preserves the recovery envelope and revokes other sessions", async () => {
    const beforeEnvelopes = await getVaultEnvelopes(alice.userId);
    const beforeItem = (await getDb().select().from(vaultItem).where(eq(vaultItem.id, itemId)))[0]!;

    // 1. Admin initiates a 30-minute request. The response never contains the token.
    const initiated = await initiate();
    expect(initiated.status).toBe(201);
    expect(initiated.body.request?.status).toBe("pending");
    const requestId = initiated.body.request!.id;
    expect(JSON.stringify(initiated.body)).not.toContain("token");

    const requestRows = await getDb()
      .select()
      .from(vaultRecoveryRequest)
      .where(eq(vaultRecoveryRequest.id, requestId));
    const requestRow = requestRows[0]!;
    expect(requestRow.status).toBe("pending");
    expect(requestRow.initiatedBy).toBe(admin.userId);
    expect(requestRow.expiresAt.getTime() - requestRow.createdAt.getTime()).toBeGreaterThan(29 * 60 * 1000);
    expect(requestRow.expiresAt.getTime() - requestRow.createdAt.getTime()).toBeLessThanOrEqual(30 * 60 * 1000);
    expect(requestRow.tokenHash).toMatch(/^[a-f0-9]{64}$/);

    // 2. Admin status shows the request and no secret material.
    const adminStatus = await readResponse<{
      recoveryConfigured: boolean;
      activeRequest: { id: string; status: string } | null;
      history: unknown[];
    }>(await adminStatusRoute(apiRequest(`/api/admin/users/${alice.userId}/recovery`, { headers: adminHeaders }), ctx(alice.userId)));
    expect(adminStatus.status).toBe(200);
    expect(adminStatus.body.recoveryConfigured).toBe(true);
    expect(adminStatus.body.activeRequest?.id).toBe(requestId);
    expect(adminStatus.body.history).toHaveLength(1);
    const adminStatusText = JSON.stringify(adminStatus.body);
    expect(adminStatusText).not.toContain("tokenHash");
    expect(adminStatusText).not.toContain(alice.recoveryKey);
    expect(adminStatusText).not.toContain("EXISTING-SECRET-VALUE");

    const adminRequest = await readResponse<{ request: { id: string } }>(
      await adminRequestRoute(apiRequest(`/api/admin/recovery/${requestId}`, { headers: adminHeaders }), ctx(requestId)),
    );
    expect(adminRequest.status).toBe(200);
    expect(JSON.stringify(adminRequest.body)).not.toContain("tokenHash");

    // 3. User sees the in-app notification and receives a one-time token bound to their session.
    const pending = await readResponse<{ request: { id: string; status: string; token?: string } }>(
      await pendingRoute(apiRequest("/api/vault/recovery/pending", { headers: aliceHeaders })),
    );
    expect(pending.status).toBe(200);
    expect(pending.body.request?.id).toBe(requestId);
    expect(pending.body.request?.token).toBeUndefined();
    expect(Object.keys(pending.body).sort()).toEqual(["recoveryConfigured", "request", "vaultConfigured"]);

    const { token } = await issueToken();
    const tokenRowAfterIssue = (
      await getDb().select().from(vaultRecoveryRequest).where(eq(vaultRecoveryRequest.id, requestId))
    )[0]!;
    expect(tokenRowAfterIssue.tokenHash).not.toBe(token);
    expect(JSON.stringify(tokenRowAfterIssue)).not.toContain(token);

    // 4. A wrong login password, wrong token and another user are rejected.
    const wrongPassword = await confirmRoute(
      apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
        headers: aliceHeaders,
        body: { token, loginPassword: "Wrong-Login-Password-2026!" },
      }),
      ctx(requestId),
    );
    expect(wrongPassword.status).toBe(403);
    expect(errorCode((await readResponse(wrongPassword)).body)).toBe("REAUTH_REQUIRED");

    const wrongToken = await confirmRoute(
      apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
        headers: aliceHeaders,
        body: { token: "x".repeat(32), loginPassword: TEST_LOGIN_PASSWORD },
      }),
      ctx(requestId),
    );
    expect(wrongToken.status).toBe(400);

    const bobConfirm = await confirmRoute(
      apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
        headers: bobHeaders,
        body: { token, loginPassword: TEST_LOGIN_PASSWORD },
      }),
      ctx(requestId),
    );
    expect(bobConfirm.status).toBe(404);

    const bobPending = await readResponse<{ request: unknown }>(
      await pendingRoute(apiRequest("/api/vault/recovery/pending", { headers: bobHeaders })),
    );
    expect(bobPending.body.request).toBeNull();

    // 5. The owner confirms with the login password and the one-time token.
    await confirm(requestId, token);

    // The token cannot be replayed for confirmation.
    const replayConfirm = await confirmRoute(
      apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
        headers: aliceHeaders,
        body: { token, loginPassword: TEST_LOGIN_PASSWORD },
      }),
      ctx(requestId),
    );
    expect(replayConfirm.status).toBe(400);

    // Admin cannot finish recovery for the user.
    const newEnvelope = await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId);
    const adminComplete = await complete({
      requestId,
      masterEnvelope: newEnvelope,
      headers: adminHeaders,
    });
    expect(adminComplete.status).toBe(404);

    const bobComplete = await complete({
      requestId,
      masterEnvelope: newEnvelope,
      headers: bobHeaders,
    });
    expect(bobComplete.status).toBe(404);

    // 6. The user completes recovery: same Vault Key, new master-password envelope only.
    const completed = await readResponse<{ ok: boolean; keyVersion: number; revokedSessions: number }>(
      await complete({ requestId, masterEnvelope: newEnvelope }),
    );
    expect(completed.status).toBe(200);
    expect(completed.body.ok).toBe(true);
    expect(completed.body.keyVersion).toBe(2);
    expect(completed.body.revokedSessions).toBe(1);

    // The current session stays valid, the other session is revoked.
    const currentSession = await getVaultEnvelopes(alice.userId);
    expect(currentSession.keyVersion).toBe(2);
    const otherSessionResponse = await pendingRoute(apiRequest("/api/vault/recovery/pending", { headers: aliceSecondHeaders }));
    expect(otherSessionResponse.status).toBe(401);

    // 7. Existing encrypted rows were not touched and still decrypt with the same Vault Key.
    const afterItem = (await getDb().select().from(vaultItem).where(eq(vaultItem.id, itemId)))[0]!;
    expect(afterItem.ciphertext).toBe(beforeItem.ciphertext);
    expect(afterItem.nonce).toBe(beforeItem.nonce);
    const afterEnvelopes = await getVaultEnvelopes(alice.userId);
    expect(afterEnvelopes.recovery.ciphertext).toBe(beforeEnvelopes.recovery.ciphertext);
    expect(afterEnvelopes.recovery.nonce).toBe(beforeEnvelopes.recovery.nonce);
    expect(afterEnvelopes.recovery.salt).toBe(beforeEnvelopes.recovery.salt);
    expect(afterEnvelopes.master.ciphertext).toBe(newEnvelope.ciphertext);

    const keyFromNewMaster = await unwrapVaultKey(afterEnvelopes.master, NEW_MASTER_PASSWORD, alice.vaultId);
    expect(Array.from(keyFromNewMaster)).toEqual(Array.from(alice.vaultKey));
    await expect(unwrapVaultKey(afterEnvelopes.master, TEST_MASTER_PASSWORD, alice.vaultId)).rejects.toThrow();
    const decrypted = await decryptJson<VaultItemPayload>(
      afterItem,
      keyFromNewMaster,
      dataAad("item", alice.userId, itemId),
    );
    expect(decrypted).toEqual(itemPayload);

    const keyFromRecovery = await unwrapVaultKeyWithRecovery(
      afterEnvelopes.recovery,
      alice.recoveryKey,
      alice.vaultId,
    );
    expect(Array.from(keyFromRecovery)).toEqual(Array.from(alice.vaultKey));

    // Recovery envelope row and vault version are consistent; no new Recovery Key was issued.
    const recoveryRow = (
      await getDb().select().from(recoveryKeyMetadata).where(eq(recoveryKeyMetadata.vaultId, alice.vaultId))
    )[0]!;
    expect(recoveryRow.ciphertext).toBe(beforeEnvelopes.recovery.ciphertext);
    const vaultRow = (await getDb().select().from(vault).where(eq(vault.id, alice.vaultId)))[0]!;
    expect(vaultRow.keyVersion).toBe(2);
    const envelopeRow = (
      await getDb().select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, alice.vaultId))
    )[0]!;
    expect(envelopeRow.ciphertext).toBe(newEnvelope.ciphertext);

    // 8. Completed request cannot be replayed, even after its TTL has elapsed.
    await getDb()
      .update(vaultRecoveryRequest)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(vaultRecoveryRequest.id, requestId));
    const replayComplete = await complete({ requestId, masterEnvelope: newEnvelope, expectedKeyVersion: 2 });
    expect(replayComplete.status).toBe(409);
    const finalRow = (
      await getDb().select().from(vaultRecoveryRequest).where(eq(vaultRecoveryRequest.id, requestId))
    )[0]!;
    expect(finalRow.status).toBe("completed");
    expect(finalRow.completedAt).not.toBeNull();

    // 9. Audit records exist and contain no secrets.
    const auditRows = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.userId, alice.userId));
    const actions = new Set(auditRows.map((row) => row.action));
    for (const action of [
      "admin_recovery_initiated",
      "recovery_user_notified",
      "recovery_confirmed",
      "recovery_completed",
      "vault_key_rewrapped",
      "master_password_changed",
    ]) {
      expect(actions.has(action)).toBe(true);
    }
    const auditText = JSON.stringify(auditRows);
    expect(auditText).not.toContain(token);
    expect(auditText).not.toContain(alice.recoveryKey);
    expect(auditText).not.toContain(NEW_MASTER_PASSWORD);
    expect(auditText).not.toContain("EXISTING-SECRET-VALUE");
  });

  it("allows the user and the administrator to cancel a request", async () => {
    const first = await initiate();
    expect(first.status).toBe(201);
    const firstId = first.body.request!.id;
    const cancelledByUser = await readResponse<{ request: { status: string } }>(
      await userCancelRoute(apiRequest(`/api/vault/recovery/${firstId}/cancel`, { method: "POST", headers: aliceHeaders }), ctx(firstId)),
    );
    expect(cancelledByUser.status).toBe(200);
    expect(cancelledByUser.body.request.status).toBe("cancelled");

    const afterCancel = await readResponse<{ request: unknown }>(
      await pendingRoute(apiRequest("/api/vault/recovery/pending", { headers: aliceHeaders })),
    );
    expect(afterCancel.body.request).toBeNull();

    const second = await initiate();
    expect(second.status).toBe(201);
    const secondId = second.body.request!.id;
    const cancelledByAdmin = await readResponse<{ request: { status: string } }>(
      await adminCancelRoute(
        apiRequest(`/api/admin/recovery/${secondId}/cancel`, {
          headers: adminHeaders,
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
        ctx(secondId),
      ),
    );
    expect(cancelledByAdmin.status).toBe(200);
    expect(cancelledByAdmin.body.request.status).toBe("cancelled");
    const cancelledEvents = await getDb()
      .select()
      .from(auditLog)
      .where(inArray(auditLog.action, ["recovery_cancelled"]));
    expect(cancelledEvents.length).toBeGreaterThanOrEqual(2);
  });

  it("expires requests after 30 minutes and frees the active slot for a new request", async () => {
    const initiated = await initiate();
    expect(initiated.status).toBe(201);
    const requestId = initiated.body.request!.id;
    await getDb()
      .update(vaultRecoveryRequest)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(vaultRecoveryRequest.id, requestId));

    const pending = await readResponse<{ request: unknown }>(
      await pendingRoute(apiRequest("/api/vault/recovery/pending", { headers: aliceHeaders })),
    );
    expect(pending.status).toBe(200);
    expect(pending.body.request).toBeNull();
    const expiredRow = (
      await getDb().select().from(vaultRecoveryRequest).where(eq(vaultRecoveryRequest.id, requestId))
    )[0]!;
    expect(expiredRow.status).toBe("expired");
    const expiredAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "recovery_expired")));
    expect(expiredAudit.length).toBeGreaterThanOrEqual(1);

    const next = await initiate();
    expect(next.status).toBe(201);
    expect(next.body.request?.id).not.toBe(requestId);
  });

  it("rejects completion of a confirmed request after expiry and records the expiry once", async () => {
    const initiated = await initiate();
    expect(initiated.status).toBe(201);
    const requestId = initiated.body.request!.id;
    const { token } = await issueToken();
    await confirm(requestId, token);
    await getDb()
      .update(vaultRecoveryRequest)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(vaultRecoveryRequest.id, requestId));

    const envelope = await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId);
    const expiredComplete = await complete({ requestId, masterEnvelope: envelope, expectedKeyVersion: 1 });
    expect(expiredComplete.status).toBe(400);
    const row = (
      await getDb().select().from(vaultRecoveryRequest).where(eq(vaultRecoveryRequest.id, requestId))
    )[0]!;
    expect(row.status).toBe("expired");
    const expiredAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "recovery_expired")));
    expect(expiredAudit.length).toBe(1);
    const vaultRow = (await getDb().select().from(vault).where(eq(vault.id, alice.vaultId)))[0]!;
    expect(vaultRow.keyVersion).toBe(1);
  });

  it("keeps only one active request when two administrators initiate concurrently", async () => {
    const [first, second] = await Promise.all([initiate(), initiate()]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const active = await getDb()
      .select()
      .from(vaultRecoveryRequest)
      .where(and(eq(vaultRecoveryRequest.userId, alice.userId), inArray(vaultRecoveryRequest.status, ["pending", "confirmed"])));
    expect(active).toHaveLength(1);
  });

  it("cancels a pending request when the master password is changed normally", async () => {
    const initiated = await initiate();
    expect(initiated.status).toBe(201);
    const requestId = initiated.body.request!.id;
    const { token } = await issueToken();
    await confirm(requestId, token);

    const newEnvelope = await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId);
    const changed = await readResponse<{ ok: boolean; keyVersion: number; cancelledRecoveryRequests: number }>(
      await masterChangeRoute(
        apiRequest("/api/vault/master-password/change", {
          method: "POST",
          headers: aliceHeaders,
          body: {
            masterEnvelope: newEnvelope,
            loginPassword: TEST_LOGIN_PASSWORD,
            keyVerifier: await computeVaultKeyVerifier(alice.vaultKey, alice.vaultId),
          },
        }),
      ),
    );
    expect(changed.status).toBe(200);
    expect(changed.body.keyVersion).toBe(2);
    expect(changed.body.cancelledRecoveryRequests).toBe(1);
    const row = (
      await getDb().select().from(vaultRecoveryRequest).where(eq(vaultRecoveryRequest.id, requestId))
    )[0]!;
    expect(row.status).toBe("cancelled");

    const staleComplete = await complete({ requestId, masterEnvelope: newEnvelope, expectedKeyVersion: 2 });
    expect(staleComplete.status).toBe(409);
    const cancelledAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "recovery_cancelled")));
    expect(cancelledAudit.length).toBeGreaterThanOrEqual(1);
  });

  it("revokes trusted devices after admin-assisted recovery and requires re-enrollment", async () => {
    const identity = await createDeviceIdentity({
      userId: alice.userId,
      vaultId: alice.vaultId,
      keyVersion: 1,
      vaultKey: alice.vaultKey,
      name: "Recovery browser",
    });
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

    const initiated = await initiate();
    expect(initiated.status).toBe(201);
    const requestId = initiated.body.request!.id;
    const { token } = await issueToken();
    await confirm(requestId, token);
    const newEnvelope = await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId);
    const completed = await readResponse<{ ok: boolean; revokedSessions: number; revokedDevices: number }>(
      await complete({ requestId, masterEnvelope: newEnvelope, expectedKeyVersion: 1 }),
    );
    expect(completed.status).toBe(200);
    expect(completed.body.revokedDevices).toBeGreaterThanOrEqual(1);

    const deviceRow = (
      await getDb().select().from(trustedDevice).where(eq(trustedDevice.id, identity.deviceId))
    )[0]!;
    expect(deviceRow.status).toBe("revoked");
    expect(deviceRow.revokedAt).not.toBeNull();
    const envelopeRows = await getDb()
      .select()
      .from(trustedDeviceEnvelope)
      .where(eq(trustedDeviceEnvelope.deviceId, identity.deviceId));
    expect(envelopeRows).toHaveLength(0);
    const challenge = await deviceChallengeRoute(
      apiRequest(`/api/account/devices/${identity.deviceId}/challenge`, {
        headers: aliceHeaders,
        body: { purpose: DEVICE_CHALLENGE_PURPOSE },
      }),
      ctx(identity.deviceId),
    );
    expect(challenge.status).toBe(403);
    const revokedAudit = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, alice.userId), eq(auditLog.action, "device.revoked")));
    expect(revokedAudit.length).toBeGreaterThanOrEqual(1);
  });

  it("requires authorization, rejects plaintext secrets in completion payloads and limits password reauth", async () => {
    const initiated = await initiate();
    const requestId = initiated.body.request!.id;
    const { token } = await issueToken();

    // Unauthenticated access.
    expect((await pendingRoute(apiRequest("/api/vault/recovery/pending"))).status).toBe(401);
    expect(
      (
        await confirmRoute(
          apiRequest(`/api/vault/recovery/${requestId}/confirm`, { body: { token, loginPassword: TEST_LOGIN_PASSWORD } }),
          ctx(requestId),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await completeRoute(
          apiRequest(`/api/vault/recovery/${requestId}/complete`, {
            body: { masterEnvelope: await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId), expectedKeyVersion: 1 },
          }),
          ctx(requestId),
        )
      ).status,
    ).toBe(401);

    // Non-admin cannot initiate or view recovery status for another user.
    expect(
      (
        await adminInitiateRoute(
          apiRequest(`/api/admin/users/${alice.userId}/recovery`, {
            headers: bobHeaders,
            body: { adminPassword: TEST_LOGIN_PASSWORD },
          }),
          ctx(alice.userId),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await adminStatusRoute(
          apiRequest(`/api/admin/users/${alice.userId}/recovery`, { headers: bobHeaders }),
          ctx(alice.userId),
        )
      ).status,
    ).toBe(403);

    // Plaintext secrets are rejected by strict schemas at every step.
    const withRecoveryKey = await confirmRoute(
      apiRequest(`/api/vault/recovery/${requestId}/confirm`, {
        headers: aliceHeaders,
        body: { token, loginPassword: TEST_LOGIN_PASSWORD, recoveryKey: alice.recoveryKey },
      }),
      ctx(requestId),
    );
    expect(withRecoveryKey.status).toBe(400);

    await confirm(requestId, token);
    const completeWithSecret = await completeRoute(
      apiRequest(`/api/vault/recovery/${requestId}/complete`, {
        headers: aliceHeaders,
        body: {
          masterEnvelope: await wrapVaultKey(alice.vaultKey, NEW_MASTER_PASSWORD, alice.vaultId),
          expectedKeyVersion: 1,
          masterPassword: NEW_MASTER_PASSWORD,
          recoveryKey: alice.recoveryKey,
          vaultKey: Buffer.from(alice.vaultKey).toString("base64"),
        },
      }),
      ctx(requestId),
    );
    expect(completeWithSecret.status).toBe(400);
    const completionError = await readResponse(completeWithSecret);
    expect(errorCode(completionError.body)).toBe("VALIDATION_ERROR");

    // Free the active slot and use a separate request for brute-force testing of the login-password reauth.
    const cancelConfirmed = await userCancelRoute(
      apiRequest(`/api/vault/recovery/${requestId}/cancel`, { method: "POST", headers: aliceHeaders }),
      ctx(requestId),
    );
    expect(cancelConfirmed.status).toBe(200);
    await getRedis().del(`aegis:rl:recovery:reauth:${alice.userId}`);
    const second = await initiate();
    expect(second.status).toBe(201);
    const secondId = second.body.request!.id;
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await confirmRoute(
        apiRequest(`/api/vault/recovery/${secondId}/confirm`, {
          headers: aliceHeaders,
          body: { token: "x".repeat(32), loginPassword: "Wrong-Login-Password-2026!" },
        }),
        ctx(secondId),
      );
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 5)).toEqual([403, 403, 403, 403, 403]);
    expect(statuses[5]).toBe(429);
    await getRedis().del(`aegis:rl:recovery:reauth:${alice.userId}`);
  });
});
