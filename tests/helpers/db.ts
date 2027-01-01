import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { dataAad } from "@/lib/crypto/constants";
import { createDeviceIdentity } from "@/lib/crypto/device";
import { computeVaultKeyVerifier, generateRecoveryKey, generateVaultKey, wrapVaultKey, wrapVaultKeyWithRecovery } from "@/lib/crypto/vault";
import { encryptJson } from "@/lib/crypto/vault";
import { getAdminSql } from "@/lib/db";
import { getRedis } from "@/lib/redis";
import { activateAccountSchema } from "@/lib/validation";
import { bootstrapAdmin, completeActivation, createUserByAdmin } from "@/lib/services/users";

export const TEST_MASTER_PASSWORD = "Master-Password-Test-2026!";
export const TEST_LOGIN_PASSWORD = "Login-Password-Test-2026!";

export function testHeaders(extra?: Record<string, string>): Headers {
  const headers: Record<string, string> = {
    origin: "http://127.0.0.1:3000",
    "content-type": "application/json",
    "user-agent": "aegis-vitest",
    "x-forwarded-for": "127.0.0.1",
    ...extra,
  };
  const proxySecret = process.env.PROXY_SHARED_SECRET;
  if (proxySecret && !("x-aegis-proxy-token" in headers)) headers["x-aegis-proxy-token"] = proxySecret;
  return new Headers(headers);
}

export async function resetDatabase(): Promise<void> {
  await getAdminSql().unsafe(`
    TRUNCATE TABLE
      audit_log, security_event, security_policy,
      favorite, note_tag, note, notebook, vault_item_tag, item_revision, vault_item, tag, category,
      recovery_key_metadata, vault_recovery_request, vault_key_envelope, vault, invitation, user_role,
      trusted_device_session, trusted_device_challenge, trusted_device_envelope, trusted_device,
      passkey, two_factor, verification, account, session, "user"
    RESTART IDENTITY CASCADE
  `);
  try {
    await getRedis().flushdb();
  } catch {
    // Redis availability is asserted by tests that depend on it.
  }
}

export function tokenFromInviteUrl(url: string): string {
  const token = url.split("/").pop();
  if (!token) throw new Error("Invite URL has no token");
  return token;
}

export type ActivatedDevice = {
  id: string;
  name: string;
  publicKey: string;
  signingKey: CryptoKey;
  unlockKey: CryptoKey;
};

export type ActivatedUser = {
  userId: string;
  username: string;
  password: string;
  loginPassword: string;
  vaultId: string;
  vaultKey: Uint8Array;
  keyVerifier: string;
  recoveryKey: string;
  inviteUrl: string;
  device?: ActivatedDevice;
};

export async function activateUserFromInvite(params: {
  inviteUrl: string;
  userId: string;
  username: string;
  loginPassword?: string;
  withDefaultCategory?: boolean;
  withTrustedDevice?: boolean;
}): Promise<ActivatedUser> {
  const loginPassword = params.loginPassword ?? TEST_LOGIN_PASSWORD;
  const token = tokenFromInviteUrl(params.inviteUrl);
  const vaultId = randomUUID();
  const vaultKey = await generateVaultKey();
  const masterEnvelope = await wrapVaultKey(vaultKey, TEST_MASTER_PASSWORD, vaultId);
  const recoveryKey = await generateRecoveryKey();
  const recoveryEnvelope = await wrapVaultKeyWithRecovery(vaultKey, recoveryKey, vaultId);
  const keyVerifier = await computeVaultKeyVerifier(vaultKey, vaultId);
  const defaultCategories = params.withDefaultCategory
    ? await Promise.all(
        ["Социальные сети", "Работа"].map(async (name) => {
          const id = randomUUID();
          const payload = await encryptJson(
            { name, color: "#0f5c46", icon: "shield", description: "" },
            vaultKey,
            dataAad("category", params.userId, id),
          );
          return { id, payload };
        }),
      )
    : [];
  let trustedDevicePayload:
    | {
        deviceId: string;
        name: string;
        publicKey: string;
        algorithm: "ECDSA-P256-SHA256";
        envelope: Awaited<ReturnType<typeof createDeviceIdentity>>["envelope"];
      }
    | undefined;
  let device: ActivatedDevice | undefined;
  if (params.withTrustedDevice) {
    const identity = await createDeviceIdentity({
      userId: params.userId,
      vaultId,
      keyVersion: 1,
      vaultKey,
      name: "Test browser",
    });
    trustedDevicePayload = {
      deviceId: identity.deviceId,
      name: identity.name,
      publicKey: identity.publicKey,
      algorithm: identity.algorithm,
      envelope: identity.envelope,
    };
    device = {
      id: identity.deviceId,
      name: identity.name,
      publicKey: identity.publicKey,
      signingKey: identity.signingKey,
      unlockKey: identity.unlockKey,
    };
  }
  const parsed = activateAccountSchema.parse({
    token,
    loginPassword,
    vaultId,
    masterEnvelope,
    recoveryEnvelope,
    keyVerifier,
    trustedDevice: trustedDevicePayload,
    defaultCategories,
  });
  await completeActivation(parsed, testHeaders());
  return {
    userId: params.userId,
    username: params.username,
    password: TEST_MASTER_PASSWORD,
    loginPassword,
    vaultId,
    vaultKey,
    keyVerifier,
    recoveryKey,
    inviteUrl: params.inviteUrl,
    device,
  };
}

export async function createActiveUser(
  adminId: string,
  username: string,
  options?: { withDefaultCategory?: boolean; loginPassword?: string; withTrustedDevice?: boolean },
): Promise<ActivatedUser> {
  const created = await createUserByAdmin({ username, actorId: adminId, headers: testHeaders() });
  return activateUserFromInvite({
    inviteUrl: created.inviteUrl,
    userId: created.userId,
    username: created.username,
    loginPassword: options?.loginPassword,
    withDefaultCategory: options?.withDefaultCategory,
    withTrustedDevice: options?.withTrustedDevice,
  });
}

export async function createActiveAdmin(username = "admin"): Promise<ActivatedUser> {
  const boot = await bootstrapAdmin(username);
  if (boot.alreadyBootstrapped) throw new Error("Admin already exists; reset the database first");
  return activateUserFromInvite({ inviteUrl: boot.inviteUrl, userId: boot.userId, username: boot.username });
}

export function cookieHeaderFromSetCookie(headers: Headers): string {
  const cookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie")].filter((value): value is string => Boolean(value));
  return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

export async function loginAs(
  username: string,
  password: string,
): Promise<{ headers: Headers; userId: string }> {
  const result = (await auth.api.signInUsername({
    body: { username, password },
    headers: testHeaders(),
    returnHeaders: true,
  })) as unknown as { headers: Headers; response: { user: { id: string } } };
  const cookie = cookieHeaderFromSetCookie(result.headers);
  return {
    userId: result.response.user.id,
    headers: testHeaders({ cookie }),
  };
}
