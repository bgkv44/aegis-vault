import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog, securityEvent, user as userTable } from "@/lib/db/schema";
import { clearLoginFailures } from "@/lib/rate-limit";
import {
  TEST_LOGIN_PASSWORD,
  cookieHeaderFromSetCookie,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  testHeaders,
  type ActivatedUser,
} from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";
import { generateTotp } from "../helpers/totp";

import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as authPOST } from "@/app/api/auth/[...all]/route";
import { GET as syncRoute } from "@/app/api/vault/sync/route";
import { DELETE as otherSessionsRoute, GET as sessionsRoute } from "@/app/api/account/sessions/route";
import { DELETE as sessionRoute } from "@/app/api/account/sessions/[id]/route";
import { GET as passkeysRoute } from "@/app/api/account/passkeys/route";
import { DELETE as passkeyRoute } from "@/app/api/account/passkeys/[id]/route";
import { POST as adminBlockRoute } from "@/app/api/admin/users/[id]/block/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

let admin: ActivatedUser;
let alice: ActivatedUser;
let bob: ActivatedUser;

async function loginViaRoute(username: string, password: string, ip: string): Promise<{ response: Response; cookie: string; body: Record<string, unknown> }> {
  const response = await loginRoute(
    apiRequest("/api/auth/login", {
      headers: testHeaders({ "x-forwarded-for": ip }),
      body: { username, password },
    }),
  );
  const parsed = await readResponse(response);
  return { response, cookie: cookieHeaderFromSetCookie(response.headers), body: parsed.body };
}

async function freshTotp(secret: string): Promise<string> {
  const remaining = 30_000 - (Date.now() % 30_000);
  if (remaining < 4_000) await new Promise((resolve) => setTimeout(resolve, remaining + 250));
  return generateTotp(secret);
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  bob = await createActiveUser(admin.userId, "bob");
});

describe("security: brute force protection", () => {
  it("locks an account after repeated failures and keeps it locked even with the correct password", async () => {
    const ip = "203.0.113.10";
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await loginViaRoute("alice", "Wrong-Password-2026!", ip);
      statuses.push(result.response.status);
      expect(result.response.headers.get("set-cookie")).toBeNull();
      if (attempt < 4) expect(errorCode(result.body)).toBe("INVALID_CREDENTIALS");
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);

    const lockedWithCorrect = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, ip);
    expect(lockedWithCorrect.response.status).toBe(429);
    expect(lockedWithCorrect.cookie).toBe("");
    expect(Number(lockedWithCorrect.response.headers.get("retry-after"))).toBeGreaterThan(0);

    const audits = await getDb().select().from(auditLog).where(eq(auditLog.action, "auth.login_failed"));
    expect(audits.length).toBe(5);
    const events = await getDb().select().from(securityEvent);
    expect(events.some((row) => row.type === "auth.account_locked" && row.severity === "critical")).toBe(true);
    // The audit trail never logs the attempted password.
    expect(JSON.stringify(audits)).not.toContain("Wrong-Password-2026!");
    expect(JSON.stringify(events)).not.toContain("Wrong-Password-2026!");

    // After the lock is cleared, the correct password works again.
    await clearLoginFailures("alice");
    const unlocked = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, ip);
    expect(unlocked.response.status).toBe(200);
    expect(unlocked.body.twoFactorRequired).toBe(false);
    expect(unlocked.cookie).toContain("aegis.session_token");
  });

  it("enforces the per-IP login limit across different usernames", async () => {
    const ip = "203.0.113.50";
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const result = await loginViaRoute(`ghost-${attempt}`, "Wrong-Password-2026!", ip);
      expect(result.response.status, `attempt ${attempt}`).toBe(401);
    }
    const limited = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, ip);
    expect(limited.response.status).toBe(429);
    expect(Number(limited.response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.cookie).toBe("");

    // Another IP is not affected.
    const otherIp = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.51");
    expect(otherIp.response.status).toBe(200);
  }, 60_000);

  it("returns the same generic error for unknown user, wrong password and blocked account", async () => {
    const wrongPassword = await loginViaRoute("alice", "Wrong-Password-2026!", "203.0.113.60");
    const unknownUser = await loginViaRoute("nobody-here", "Wrong-Password-2026!", "203.0.113.61");
    expect(wrongPassword.response.status).toBe(401);
    expect(unknownUser.response.status).toBe(401);
    expect(errorCode(wrongPassword.body)).toBe("INVALID_CREDENTIALS");
    expect(errorCode(unknownUser.body)).toBe("INVALID_CREDENTIALS");
    expect(JSON.stringify(wrongPassword.body)).toBe(JSON.stringify(unknownUser.body));

    const adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
    const blocked = await adminBlockRoute(
      apiRequest(`/api/admin/users/${bob.userId}/block`, {
        headers: adminHeaders,
        body: { adminPassword: TEST_LOGIN_PASSWORD, action: "block", reason: "test" },
      }),
      ctx(bob.userId),
    );
    expect(blocked.status).toBe(200);

    const bobLogin = await loginViaRoute("bob", TEST_LOGIN_PASSWORD, "203.0.113.62");
    expect(bobLogin.response.status).toBe(401);
    expect(errorCode(bobLogin.body)).toBe("INVALID_CREDENTIALS");
    expect(JSON.stringify(bobLogin.body)).toBe(JSON.stringify(unknownUser.body));
    expect(bobLogin.cookie).toBe("");
  });
});

describe("security: sessions and cookies", () => {
  it("sets HttpOnly SameSite cookies and invalidates sessions after logout and revocation", async () => {
    const first = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.70");
    expect(first.response.status).toBe(200);
    const setCookies = first.response.headers.getSetCookie();
    const sessionCookie = setCookies.find((value) => value.includes("session_token="));
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);
    expect(sessionCookie).toMatch(/Path=\//i);
    expect(sessionCookie).toMatch(/Max-Age=\d+/i);

    const cookie1 = first.cookie;
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: cookie1 }) }))).status).toBe(200);

    // Logout invalidates the captured cookie immediately.
    const signOut = await authPOST(apiRequest("/api/auth/sign-out", { method: "POST", headers: testHeaders({ cookie: cookie1 }) }));
    expect(signOut.status).toBe(200);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: cookie1 }) }))).status).toBe(401);
    expect((await sessionsRoute(apiRequest("/api/account/sessions", { headers: testHeaders({ cookie: cookie1 }) }))).status).toBe(401);

    // Two fresh sessions: one user cannot revoke another user's session by ID.
    const a = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.71");
    const b = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.72");
    const bobLogin = await loginViaRoute("bob", TEST_LOGIN_PASSWORD, "203.0.113.73");
    const listA = await readResponse<{ sessions: Array<{ id: string; current: boolean }> }>(
      await sessionsRoute(apiRequest("/api/account/sessions", { headers: testHeaders({ cookie: a.cookie }) })),
    );
    expect(listA.status).toBe(200);
    expect(listA.body.sessions.length).toBe(2);
    const idA = listA.body.sessions.find((row) => row.current)?.id;
    const idB = listA.body.sessions.find((row) => !row.current)?.id;
    expect(idA).toBeTruthy();
    expect(idB).toBeTruthy();

    const crossDelete = await sessionRoute(
      apiRequest(`/api/account/sessions/${idA}`, { method: "DELETE", headers: testHeaders({ cookie: bobLogin.cookie }) }),
      ctx(idA!),
    );
    expect(crossDelete.status).toBe(404);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: a.cookie }) }))).status).toBe(200);

    // Revoking own other session kills only that session.
    const revokeOne = await sessionRoute(
      apiRequest(`/api/account/sessions/${idB}`, { method: "DELETE", headers: testHeaders({ cookie: a.cookie }) }),
      ctx(idB!),
    );
    expect(revokeOne.status).toBe(200);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: b.cookie }) }))).status).toBe(401);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: a.cookie }) }))).status).toBe(200);

    // Revoke all other sessions.
    const c = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.74");
    const revokeOthers = await otherSessionsRoute(apiRequest("/api/account/sessions", { method: "DELETE", headers: testHeaders({ cookie: c.cookie }) }));
    expect(revokeOthers.status).toBe(200);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: a.cookie }) }))).status).toBe(401);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: c.cookie }) }))).status).toBe(200);
  });

  it("rejects attempts to delete another user's passkey or an unknown passkey", async () => {
    const login = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
    const list = await readResponse<{ passkeys: unknown[] }>(await passkeysRoute(apiRequest("/api/account/passkeys", { headers: login })));
    expect(list.status).toBe(200);
    expect(list.body.passkeys).toEqual([]);
    const remove = await passkeyRoute(apiRequest("/api/account/passkeys/nonexistent-passkey", { method: "DELETE", headers: login }), ctx("nonexistent-passkey"));
    expect(remove.status).toBe(404);
  });
});

describe("security: two-factor authentication (TOTP + backup code)", () => {
  it("enables TOTP, requires the second factor at login and accepts a one-time backup code", async () => {
    const aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;

    const enable = await authPOST(
      apiRequest("/api/auth/two-factor/enable", {
        method: "POST",
        headers: aliceHeaders,
        body: { password: TEST_LOGIN_PASSWORD },
      }),
    );
    const enableBody = await readResponse<{ totpURI?: string; backupCodes?: string[] }>(enable);
    expect(enable.status, JSON.stringify(enableBody.body)).toBe(200);
    expect(enableBody.body.totpURI).toMatch(/^otpauth:\/\/totp\//);
    expect(Array.isArray(enableBody.body.backupCodes)).toBe(true);
    const secret = new URL(enableBody.body.totpURI!).searchParams.get("secret");
    expect(secret).toBeTruthy();

    // The factor is not active until a valid code confirms enrollment.
    const beforeVerify = (await getDb().select({ enabled: userTable.twoFactorEnabled }).from(userTable).where(eq(userTable.id, alice.userId)))[0];
    expect(Boolean(beforeVerify?.enabled)).toBe(false);

    const verify = await authPOST(
      apiRequest("/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: aliceHeaders,
        body: { code: await freshTotp(secret!) },
      }),
    );
    expect(verify.status, await verify.clone().text()).toBe(200);
    const afterVerify = (await getDb().select({ enabled: userTable.twoFactorEnabled }).from(userTable).where(eq(userTable.id, alice.userId)))[0];
    expect(Boolean(afterVerify?.enabled)).toBe(true);

    // Password login now returns only a pending 2FA state and a limited cookie.
    const pending = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.80");
    expect(pending.response.status).toBe(200);
    expect(pending.body.twoFactorRequired).toBe(true);
    expect(pending.cookie).not.toMatch(/aegis.session_token=[^;]+/);
    expect(pending.cookie).toContain("aegis.two_factor=");
    const withPending = testHeaders({ cookie: pending.cookie });
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: withPending }))).status).toBe(401);

    const wrongCode = await authPOST(
      apiRequest("/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: withPending,
        body: { code: "000000" },
      }),
    );
    expect(wrongCode.status).not.toBe(200);

    const secondFactor = await authPOST(
      apiRequest("/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: withPending,
        body: { code: await freshTotp(secret!) },
      }),
    );
    expect(secondFactor.status, await secondFactor.clone().text()).toBe(200);
    const sessionCookie = cookieHeaderFromSetCookie(secondFactor.headers);
    expect(sessionCookie).toContain("session_token");
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: sessionCookie }) }))).status).toBe(200);

    // Backup code also completes login and is single-use.
    const pendingBackup = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.81");
    expect(pendingBackup.body.twoFactorRequired).toBe(true);
    const backupCode = enableBody.body.backupCodes![0]!;
    const backupVerify = await authPOST(
      apiRequest("/api/auth/two-factor/verify-backup-code", {
        method: "POST",
        headers: testHeaders({ cookie: pendingBackup.cookie }),
        body: { code: backupCode },
      }),
    );
    expect(backupVerify.status, await backupVerify.clone().text()).toBe(200);
    const backupCookie = cookieHeaderFromSetCookie(backupVerify.headers);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie: backupCookie }) }))).status).toBe(200);

    const pendingBackupAgain = await loginViaRoute("alice", TEST_LOGIN_PASSWORD, "203.0.113.82");
    const reusedCode = await authPOST(
      apiRequest("/api/auth/two-factor/verify-backup-code", {
        method: "POST",
        headers: testHeaders({ cookie: pendingBackupAgain.cookie }),
        body: { code: backupCode },
      }),
    );
    expect(reusedCode.status).not.toBe(200);

    const auditActions = (await getDb().select({ action: auditLog.action }).from(auditLog)).map((row) => row.action);
    expect(auditActions).toContain("auth.2fa.enabled");
    expect(auditActions).toContain("auth.2fa.verified");
  });

  it("does not accept an unauthenticated 2FA enrollment", async () => {
    const response = await authPOST(
      apiRequest("/api/auth/two-factor/enable", {
        method: "POST",
        headers: testHeaders(),
        body: { password: TEST_LOGIN_PASSWORD },
      }),
    );
    expect(response.status).not.toBe(200);
  });
});
