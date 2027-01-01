import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { dataAad } from "@/lib/crypto/constants";
import { encryptJson, type EncryptedBlob } from "@/lib/crypto/vault";
import { safeExternalUrl } from "@/lib/utils";
import {
  TEST_LOGIN_PASSWORD,
  createActiveAdmin,
  createActiveUser,
  loginAs,
  resetDatabase,
  type ActivatedUser,
} from "../helpers/db";
import { TEST_ORIGIN, apiRequest, errorCode, readResponse } from "../helpers/api";

import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as createCategoryRoute } from "@/app/api/categories/route";
import { POST as createItemRoute } from "@/app/api/items/route";
import { PATCH as patchItemRoute } from "@/app/api/items/[id]/route";
import { POST as adminCreateUserRoute } from "@/app/api/admin/users/route";
import { POST as adminBlockRoute } from "@/app/api/admin/users/[id]/block/route";
import { GET as adminAuditRoute } from "@/app/api/admin/audit/route";
import { GET as syncRoute } from "@/app/api/vault/sync/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

let admin: ActivatedUser;
let alice: ActivatedUser;
let adminHeaders: Headers;
let aliceHeaders: Headers;

function headersWith(base: Headers, overrides: Record<string, string | null>): Headers {
  const headers = new Headers(base);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(key);
    else headers.set(key, value);
  }
  return headers;
}

async function categoryPayloadFor(id: string): Promise<EncryptedBlob> {
  return encryptJson({ name: "CSRF test", color: "#0f5c46", icon: "key", description: "" }, alice.vaultKey, dataAad("category", alice.userId, id));
}

async function validCategoryBody(): Promise<Record<string, unknown>> {
  const id = randomUUID();
  return { id, parentId: null, payload: await categoryPayloadFor(id) };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createActiveAdmin("admin");
  alice = await createActiveUser(admin.userId, "alice");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  aliceHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
});

describe("security: CSRF / same-origin enforcement", () => {
  it("rejects state-changing requests without a matching Origin and Sec-Fetch-Site", async () => {
    const body = await validCategoryBody();
    const bodyText = JSON.stringify(body);

    const missingOrigin = new Request(`${TEST_ORIGIN}/api/categories`, {
      method: "POST",
      headers: headersWith(aliceHeaders, { origin: null, "content-type": "application/json" }),
      body: bodyText,
    });
    expect((await createCategoryRoute(missingOrigin)).status).toBe(403);

    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:3000.evil.example", "file://"]) {
      const request = new Request(`${TEST_ORIGIN}/api/categories`, {
        method: "POST",
        headers: headersWith(aliceHeaders, { origin, "content-type": "application/json" }),
        body: bodyText,
      });
      const response = await readResponse(await createCategoryRoute(request));
      expect(response.status, `origin ${origin}`).toBe(403);
      expect(errorCode(response.body)).toBe("CSRF_REJECTED");
    }

    const crossSiteFetch = new Request(`${TEST_ORIGIN}/api/categories`, {
      method: "POST",
      headers: headersWith(aliceHeaders, { origin: TEST_ORIGIN, "sec-fetch-site": "cross-site", "content-type": "application/json" }),
      body: bodyText,
    });
    expect((await createCategoryRoute(crossSiteFetch)).status).toBe(403);

    const sameOrigin = new Request(`${TEST_ORIGIN}/api/categories`, {
      method: "POST",
      headers: headersWith(aliceHeaders, { origin: TEST_ORIGIN, "sec-fetch-site": "same-origin", "content-type": "application/json" }),
      body: bodyText,
    });
    expect((await createCategoryRoute(sameOrigin)).status).toBe(201);

    // A safe GET is not a state-changing CSRF target and stays readable.
    const evilGet = await syncRoute(apiRequest("/api/vault/sync", { headers: headersWith(aliceHeaders, { origin: "https://evil.example" }) }));
    expect(evilGet.status).toBe(200);
  });

  it("protects login, admin actions and the item API from cross-site requests", async () => {
    const evilLogin = await loginRoute(
      apiRequest("/api/auth/login", { headers: { origin: "https://evil.example" }, body: { username: "alice", password: TEST_LOGIN_PASSWORD } }),
    );
    expect(evilLogin.status).toBe(403);
    expect(evilLogin.headers.get("set-cookie")).toBeNull();

    const missingOriginLogin = new Request(`${TEST_ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", password: TEST_LOGIN_PASSWORD }),
    });
    expect((await loginRoute(missingOriginLogin)).status).toBe(403);

    const evilBlock = await adminBlockRoute(
      apiRequest(`/api/admin/users/${alice.userId}/block`, {
        headers: { ...Object.fromEntries(adminHeaders.entries()), origin: "https://evil.example" },
        body: { adminPassword: TEST_LOGIN_PASSWORD, action: "block" },
      }),
      ctx(alice.userId),
    );
    expect(evilBlock.status).toBe(403);
    expect((await syncRoute(apiRequest("/api/vault/sync", { headers: aliceHeaders }))).status).toBe(200);

    const itemId = randomUUID();
    const evilPatch = await patchItemRoute(
      apiRequest(`/api/items/${itemId}`, {
        method: "PATCH",
        headers: { ...Object.fromEntries(aliceHeaders.entries()), origin: "https://evil.example" },
        body: { categoryId: null },
      }),
      ctx(itemId),
    );
    expect(evilPatch.status).toBe(403);
  });

  it("requires JSON content type and rejects oversized payloads", async () => {
    const body = await validCategoryBody();
    const plainText = new Request(`${TEST_ORIGIN}/api/categories`, {
      method: "POST",
      headers: headersWith(aliceHeaders, { "content-type": "text/plain" }),
      body: JSON.stringify(body),
    });
    expect((await createCategoryRoute(plainText)).status).toBe(415);

    const huge = JSON.stringify({ ...body, padding: "a".repeat(1_100_000) });
    const oversized = new Request(`${TEST_ORIGIN}/api/categories`, {
      method: "POST",
      headers: headersWith(aliceHeaders, { "content-type": "application/json" }),
      body: huge,
    });
    const response = await readResponse(await createCategoryRoute(oversized));
    expect(response.status).toBe(413);
    expect(errorCode(response.body)).toBe("PAYLOAD_TOO_LARGE");

    const hugeItem = JSON.stringify({ id: randomUUID(), categoryId: null, payload: "a".repeat(1_100_000), tags: [] });
    const itemOversized = await createItemRoute(
      apiRequest("/api/items", { headers: headersWith(aliceHeaders, { "content-type": "application/json" }), rawBody: hugeItem }),
    );
    expect(itemOversized.status).toBe(413);
  });
});

describe("security: SQL injection and XSS handling", () => {
  it("uses parameterized queries: SQLi payloads cannot bypass login or filters", async () => {
    const payloads: Array<{ username: string; password: string }> = [
      { username: "alice' OR '1'='1' --", password: "anything" },
      { username: "admin'--", password: "' OR 1=1 --" },
      { username: "alice", password: "' OR '1'='1" },
      { username: "\" OR \"\"=\"", password: "\" OR \"\"=\"" },
    ];
    for (const payload of payloads) {
      const response = await readResponse(
        await loginRoute(apiRequest("/api/auth/login", { headers: { "x-forwarded-for": "198.51.100.7" }, body: payload })),
      );
      expect(response.status, JSON.stringify(payload)).toBe(401);
      expect(errorCode(response.body)).toBe("INVALID_CREDENTIALS");
      expect(response.headers.get("set-cookie") ?? "").not.toContain("session_token");
    }

    const injectedUsername = await adminCreateUserRoute(
      apiRequest("/api/admin/users", { headers: adminHeaders, body: { username: "bob'; DROP TABLE \"user\"; --" } }),
    );
    expect(injectedUsername.status).toBe(400);
    expect((await readResponse(injectedUsername)).body).not.toHaveProperty("user");

    const audit = await readResponse<{ logs: unknown[]; total: number }>(
      await adminAuditRoute(apiRequest(`/api/admin/audit?action=${encodeURIComponent("' OR 1=1 --")}&userId=${encodeURIComponent("' OR '1'='1")}`, { headers: adminHeaders })),
    );
    expect(audit.status).toBe(200);
    expect(audit.body.logs).toEqual([]);
    expect(audit.body.total).toBe(0);

    // User table still exists and login still works.
    expect((await loginAs("alice", TEST_LOGIN_PASSWORD)).headers.get("cookie")).toBeTruthy();

    // Path parameters use strict validation.
    const badId = await patchItemRoute(
      apiRequest(`/api/items/${encodeURIComponent("1' OR '1'='1")}`, { method: "PATCH", headers: aliceHeaders, body: { categoryId: null } }),
      ctx("1' OR '1'='1"),
    );
    expect(badId.status).toBe(404);
  });

  it("does not reflect user input in errors and blocks dangerous URL schemes", async () => {
    const xss = "<script>alert('xss')</script>";
    const invalidLogin = await readResponse(
      await loginRoute(apiRequest("/api/auth/login", { body: { username: xss, password: "wrong-password" } })),
    );
    expect(invalidLogin.status).toBe(401);
    expect(JSON.stringify(invalidLogin.body)).not.toContain("<script>");

    const invalidCreate = await readResponse(
      await adminCreateUserRoute(apiRequest("/api/admin/users", { headers: adminHeaders, body: { username: xss } })),
    );
    expect(invalidCreate.status).toBe(400);
    expect(JSON.stringify(invalidCreate.body)).not.toContain("<script>");

    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeExternalUrl("file:///etc/passwd")).toBeNull();
    // Protocol-relative input is treated as an external https URL, never as script or same-origin.
    expect(safeExternalUrl("//evil.example/path")).toBe("https://evil.example/path");
    expect(safeExternalUrl("https://example.com/login?a=1")).toBe("https://example.com/login?a=1");
    expect(safeExternalUrl("http://example.com")).toBe("http://example.com/");
  });
});

describe("security: CSP nonce middleware", () => {
  it("sets a fresh strict nonce CSP on every request", () => {
    const first = proxy(new NextRequest("http://127.0.0.1:3000/login"));
    const second = proxy(new NextRequest("http://127.0.0.1:3000/login"));
    const firstCsp = first.headers.get("content-security-policy") ?? "";
    const secondCsp = second.headers.get("content-security-policy") ?? "";
    const firstNonce = /'nonce-([^']+)'/.exec(firstCsp)?.[1];
    const secondNonce = /'nonce-([^']+)'/.exec(secondCsp)?.[1];
    expect(firstNonce).toBeTruthy();
    expect(secondNonce).toBeTruthy();
    expect(firstNonce).not.toBe(secondNonce);
    for (const csp of [firstCsp, secondCsp]) {
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("'strict-dynamic'");
      expect(csp).toContain("'wasm-unsafe-eval'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("form-action 'self'");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(csp.slice(csp.indexOf("script-src"), csp.indexOf("style-src"))).not.toContain("unsafe-inline");
    }
  });
});
