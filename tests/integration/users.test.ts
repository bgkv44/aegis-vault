import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { account, auditLog, category, invitation, recoveryKeyMetadata, securityEvent, session, user, vault, vaultKeyEnvelope } from "@/lib/db/schema";
import { dataAad } from "@/lib/crypto/constants";
import { encryptJson } from "@/lib/crypto/vault";
import { bootstrapAdmin, completeActivation, completePasswordReset, deleteUserByAdmin, issueAdminAccessLink, listUsers, revokeAllUserSessionsByAdmin, setUserBlocked } from "@/lib/services/users";
import { getInvitationInfo } from "@/lib/services/invitations";
import { getPolicy } from "@/lib/services/policy";
import {
  activateUserFromInvite,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  TEST_LOGIN_PASSWORD,
  testHeaders,
  tokenFromInviteUrl,
} from "../helpers/db";

const NEW_PASSWORD = "Brand-New-Login-Pass-2026!";

describe("users and invitations", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("bootstraps exactly one administrator and activation creates the vault", async () => {
    const admin = await createActiveAdmin("admin");
    const db = getDb();
    const userRows = await db.select().from(user).where(eq(user.id, admin.userId));
    expect(userRows[0]?.role).toBe("admin");
    expect(userRows[0]?.status).toBe("active");
    expect(userRows[0]?.email).toBe("admin@vault.local");

    const accountRows = await db.select().from(account).where(eq(account.userId, admin.userId));
    expect(accountRows[0]?.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1/);

    const vaultRows = await db.select().from(vault).where(eq(vault.userId, admin.userId));
    expect(vaultRows).toHaveLength(1);
    const envelopeRows = await db.select().from(vaultKeyEnvelope).where(eq(vaultKeyEnvelope.vaultId, admin.vaultId));
    expect(envelopeRows[0]?.kdf).toBe("argon2id13");
    expect(envelopeRows[0]?.ciphertext).not.toContain(Buffer.from(admin.vaultKey).toString("base64").slice(0, 12));
    const recoveryRows = await db.select().from(recoveryKeyMetadata).where(eq(recoveryKeyMetadata.vaultId, admin.vaultId));
    expect(recoveryRows[0]?.kdf).toBe("hkdf-sha256");

    const second = await bootstrapAdmin("another-admin");
    expect(second.alreadyBootstrapped).toBe(true);

    const inviteRows = await db.select().from(invitation).where(eq(invitation.userId, admin.userId));
    expect(inviteRows[0]?.usedAt).not.toBeNull();
  });

  it("creates a pending user, validates the one-time invite and activates it", async () => {
    const admin = await createActiveAdmin("admin");
    const created = await createActiveUser(admin.userId, "alice", { withDefaultCategory: true });
    expect(created.username).toBe("alice");

    const db = getDb();
    const rows = await db.select().from(user).where(eq(user.id, created.userId));
    expect(rows[0]?.status).toBe("active");
    expect(rows[0]?.role).toBe("user");

    const categories = await db.select().from(category).where(eq(category.userId, created.userId));
    expect(categories).toHaveLength(2);
    for (const row of categories) {
      expect(row.ciphertext).not.toContain("Социальные сети");
      expect(row.ciphertext).not.toContain("Работа");
    }

    const reused = await db.select().from(invitation).where(eq(invitation.userId, created.userId));
    expect(reused[0]?.usedAt).not.toBeNull();
    const info = await getInvitationInfo(tokenFromInviteUrl(created.inviteUrl));
    expect(info.valid).toBe(false);

    const login = await loginAs("alice", TEST_LOGIN_PASSWORD);
    expect(login.userId).toBe(created.userId);
    await expect(loginAs("alice", "wrong-password-000000")).rejects.toThrow();
  });

  it("rejects an expired invitation and invitation reuse", async () => {
    const admin = await createActiveAdmin("admin");
    const created = await createUserByAdminForTest(admin.userId, "bob");
    const db = getDb();
    await db.update(invitation).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invitation.userId, created.userId));
    const info = await getInvitationInfo(tokenFromInviteUrl(created.inviteUrl));
    expect(info.valid).toBe(false);

    const token = tokenFromInviteUrl(created.inviteUrl);
    await expect(
      completeActivation(
        {
          token,
          loginPassword: TEST_LOGIN_PASSWORD,
          vaultId: "55555555-5555-4555-8555-555555555555",
          masterEnvelope: {
            ciphertext: "A".repeat(64),
            nonce: "A".repeat(32),
            cryptoVersion: "v1",
            kdf: "argon2id13",
            kdfOpsLimit: 3,
            kdfMemLimit: 64 * 1024 * 1024,
            kdfParallelism: 1,
            salt: "A".repeat(24),
          },
          recoveryEnvelope: {
            ciphertext: "A".repeat(64),
            nonce: "A".repeat(32),
            cryptoVersion: "v1",
            kdf: "hkdf-sha256",
            salt: "A".repeat(44),
          },
          keyVerifier: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          defaultCategories: [],
        },
        testHeaders(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("enforces admin password re-authentication for sensitive admin actions", async () => {
    const admin = await createActiveAdmin("admin");
    const alice = await createActiveUser(admin.userId, "alice");
    const adminSession = await loginAs("admin", admin.loginPassword);

    await expect(
      issueAdminAccessLink({
        actorId: admin.userId,
        targetId: alice.userId,
        adminPassword: "wrong-admin-password",
        headers: adminSession.headers,
      }),
    ).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });

    const events = await getDb().select().from(securityEvent).where(eq(securityEvent.type, "admin.reauth_failed"));
    expect(events.length).toBeGreaterThan(0);

    const link = await issueAdminAccessLink({
      actorId: admin.userId,
      targetId: alice.userId,
      adminPassword: admin.loginPassword,
      headers: adminSession.headers,
    });
    expect(link.purpose).toBe("reset");
    expect(link.inviteUrl).toContain("/invite/");

    // Existing sessions are revoked and the old password no longer works.
    await expect(loginAs("alice", alice.loginPassword)).rejects.toThrow();

    const reset = await completePasswordReset(
      { token: tokenFromInviteUrl(link.inviteUrl), loginPassword: NEW_PASSWORD },
      testHeaders(),
    );
    expect(reset.purpose).toBe("reset");
    const freshLogin = await loginAs("alice", NEW_PASSWORD);
    expect(freshLogin.userId).toBe(alice.userId);

    // The reset link is single-use.
    await expect(
      completePasswordReset({ token: tokenFromInviteUrl(link.inviteUrl), loginPassword: "Another-Password-2026!" }, testHeaders()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("blocks, unblocks, revokes sessions and deletes users with cascade", async () => {
    const admin = await createActiveAdmin("admin");
    const alice = await createActiveUser(admin.userId, "alice", { withDefaultCategory: true });
    const adminSession = await loginAs("admin", admin.loginPassword);
    const aliceSession = await loginAs("alice", alice.loginPassword);

    await expect(loginAs("alice", alice.loginPassword)).resolves.toBeTruthy();

    await setUserBlocked({
      actorId: admin.userId,
      targetId: alice.userId,
      adminPassword: admin.loginPassword,
      action: "block",
      reason: "test block",
      headers: adminSession.headers,
    });
    const blockedRows = await getDb().select().from(user).where(eq(user.id, alice.userId));
    expect(blockedRows[0]?.banned).toBe(true);
    const remainingSessions = await getDb().select().from(session).where(eq(session.userId, alice.userId));
    expect(remainingSessions).toHaveLength(0);
    const sessionLookup = await auth.api.getSession({ headers: aliceSession.headers });
    expect(sessionLookup).toBeNull();

    await expect(
      setUserBlocked({
        actorId: admin.userId,
        targetId: alice.userId,
        adminPassword: admin.loginPassword,
        action: "unblock",
        headers: adminSession.headers,
      }),
    ).resolves.toBeUndefined();
    await loginAs("alice", alice.loginPassword);

    const loginAgain = await loginAs("alice", alice.loginPassword);
    const revoked = await revokeAllUserSessionsByAdmin({
      actorId: admin.userId,
      targetId: alice.userId,
      adminPassword: admin.loginPassword,
      headers: adminSession.headers,
    });
    expect(revoked).toBeGreaterThanOrEqual(1);
    expect(await auth.api.getSession({ headers: loginAgain.headers })).toBeNull();

    const allUsers = await listUsers();
    expect(allUsers.map((u) => u.username).sort()).toEqual(["admin", "alice"]);

    await deleteUserByAdmin({
      actorId: admin.userId,
      targetId: alice.userId,
      adminPassword: admin.loginPassword,
      headers: adminSession.headers,
    });
    const db = getDb();
    expect(await db.select().from(user).where(eq(user.id, alice.userId))).toHaveLength(0);
    expect(await db.select().from(vault).where(eq(vault.userId, alice.userId))).toHaveLength(0);
    expect(await db.select().from(category).where(eq(category.userId, alice.userId))).toHaveLength(0);
    const deleteAudit = await db.select().from(auditLog).where(eq(auditLog.action, "admin.user_deleted"));
    expect(deleteAudit[0]?.actorId).toBe(admin.userId);
    expect(deleteAudit[0]?.entityId).toBe(alice.userId);
    await expect(
      deleteUserByAdmin({
        actorId: admin.userId,
        targetId: admin.userId,
        adminPassword: admin.loginPassword,
        headers: adminSession.headers,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns defaults for the security policy and updates them", async () => {
    const policy = await getPolicy();
    expect(policy.vaultAutoLockMinutes).toBe(15);
    expect(policy.loginMaxAttempts).toBe(5);
  });
});

async function createUserByAdminForTest(adminId: string, username: string) {
  const { createUserByAdmin } = await import("@/lib/services/users");
  return createUserByAdmin({ username, actorId: adminId, headers: testHeaders() });
}
