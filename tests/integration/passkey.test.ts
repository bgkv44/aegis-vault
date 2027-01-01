import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { passkey as passkeyTable } from "@/lib/db/schema";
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
import { TEST_ORIGIN, apiRequest, readResponse } from "../helpers/api";
import {
  createSoftwareAuthenticator,
  makeAuthenticationResponse,
  makeRegistrationResponse,
  type SoftwareAuthenticator,
} from "../helpers/webauthn";

import { POST as authPOST } from "@/app/api/auth/[...all]/route";
import { GET as syncRoute } from "@/app/api/vault/sync/route";

const RP_ID = "127.0.0.1";

let admin: ActivatedUser;
let alice: ActivatedUser;

function mergeCookies(...cookieHeaders: Array<string | null | undefined>): string {
  const jar = new Map<string, string>();
  for (const header of cookieHeaders) {
    if (!header) continue;
    for (const part of header.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const index = trimmed.indexOf("=");
      if (index <= 0) continue;
      jar.set(trimmed.slice(0, index), trimmed.slice(index + 1));
    }
  }
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function registrationOptions(headers: Headers): Promise<{
  response: Response;
  body: {
    challenge: string;
    rp: { id: string };
    authenticatorSelection?: { userVerification?: string };
  };
}> {
  const response = await authPOST(
    apiRequest("/api/auth/passkey/generate-register-options?name=Test%20key", {
      method: "GET",
      headers,
    }),
  );
  const parsed = await readResponse<{
    challenge: string;
    rp: { id: string };
    authenticatorSelection?: { userVerification?: string };
  }>(response);
  return { response, body: parsed.body };
}

async function authenticationOptions(): Promise<{
  response: Response;
  body: { challenge: string; userVerification?: string };
}> {
  const response = await authPOST(
    apiRequest("/api/auth/passkey/generate-authenticate-options", {
      method: "GET",
      headers: testHeaders(),
    }),
  );
  const parsed = await readResponse<{ challenge: string; userVerification?: string }>(response);
  return { response, body: parsed.body };
}

async function verifyRegistration(
  sessionHeaders: Headers,
  authenticator: SoftwareAuthenticator,
  userVerified: boolean,
): Promise<Response> {
  const options = await registrationOptions(sessionHeaders);
  expect(options.response.status).toBe(200);
  const cookie = mergeCookies(sessionHeaders.get("cookie"), cookieHeaderFromSetCookie(options.response.headers));
  return authPOST(
    apiRequest("/api/auth/passkey/verify-registration", {
      method: "POST",
      headers: testHeaders({ cookie }),
      body: {
        name: "Software key",
        response: makeRegistrationResponse({
          authenticator,
          challenge: options.body.challenge,
          origin: TEST_ORIGIN,
          rpId: RP_ID,
          userVerified,
        }),
      },
    }),
  );
}

async function verifyAuthentication(
  authenticator: SoftwareAuthenticator,
  userVerified: boolean,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  const options = await authenticationOptions();
  expect(options.response.status).toBe(200);
  const cookie = cookieHeaderFromSetCookie(options.response.headers);
  const response = await authPOST(
    apiRequest("/api/auth/passkey/verify-authentication", {
      method: "POST",
      headers: testHeaders({ cookie }),
      body: {
        response: makeAuthenticationResponse({
          authenticator,
          challenge: options.body.challenge,
          origin: TEST_ORIGIN,
          rpId: RP_ID,
          userVerified,
        }),
      },
    }),
  );
  const parsed = await readResponse<Record<string, unknown>>(response);
  return { response, body: parsed.body };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
});

describe("passkeys require user verification (F-02)", () => {
  it("requests userVerification=required for registration and login", async () => {
    const aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;

    const registration = await registrationOptions(aliceHeaders);
    expect(registration.response.status).toBe(200);
    expect(registration.body.authenticatorSelection?.userVerification).toBe("required");

    const authentication = await authenticationOptions();
    expect(authentication.response.status).toBe(200);
    expect(authentication.body.userVerification).toBe("required");
  });

  it("rejects passkey registration and login without user verification and accepts verified ones", async () => {
    const aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
    const authenticator = createSoftwareAuthenticator();

    // Registration without UV must fail.
    const unverifiedRegistration = await readResponse(
      await verifyRegistration(aliceHeaders, authenticator, false),
    );
    expect(unverifiedRegistration.status).toBe(400);
    const passkeysAfterReject = await getDb()
      .select()
      .from(passkeyTable)
      .where(eq(passkeyTable.userId, alice.userId));
    expect(passkeysAfterReject).toHaveLength(0);

    // Registration with UV succeeds and stores the credential.
    const verifiedRegistration = await readResponse(
      await verifyRegistration(aliceHeaders, authenticator, true),
    );
    expect(verifiedRegistration.status).toBe(200);
    const passkeys = await getDb()
      .select()
      .from(passkeyTable)
      .where(eq(passkeyTable.userId, alice.userId));
    expect(passkeys).toHaveLength(1);
    expect(passkeys[0]?.credentialID).toBe(authenticator.credentialId);

    // Login without UV must fail and must not create a session.
    const unverifiedLogin = await verifyAuthentication(authenticator, false);
    expect([400, 401]).toContain(unverifiedLogin.response.status);
    expect(unverifiedLogin.response.headers.get("set-cookie")).toBeNull();

    // Login with UV succeeds and returns a working session.
    const verifiedLogin = await verifyAuthentication(authenticator, true);
    expect(verifiedLogin.response.status).toBe(200);
    const cookie = cookieHeaderFromSetCookie(verifiedLogin.response.headers);
    expect(cookie).toContain("session_token");
    const synced = await syncRoute(apiRequest("/api/vault/sync", { headers: testHeaders({ cookie }) }));
    expect(synced.status).toBe(200);
  });
});
