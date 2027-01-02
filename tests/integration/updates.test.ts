import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";
import { getRedis } from "@/lib/redis";
import { resetUpdateCache } from "@/lib/services/updates";
import { APP_VERSION } from "@/lib/version";
import { GET as adminUpdatesGet, POST as adminUpdatesPost } from "@/app/api/admin/updates/route";
import { TEST_LOGIN_PASSWORD, createActiveAdmin, createActiveUser, loginAs, resetDatabase } from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

function release(version: string): Record<string, unknown> {
  return {
    tag_name: `v${version}`,
    name: `Aegis Vault ${version}`,
    body: "## Added\n- Test change",
    html_url: `https://github.com/test-owner/test-repo/releases/tag/v${version}`,
    published_at: "2027-01-02T10:00:00Z",
    draft: false,
    prerelease: false,
  };
}

let dir: string;
let adminId: string;
let adminHeaders: Headers;
let userHeaders: Headers;
const originalUpdatesDir = process.env.AEGIS_UPDATES_DIR;
const originalUpdateRepo = process.env.AEGIS_UPDATE_REPO;

beforeEach(async () => {
  await resetDatabase();
  dir = await mkdtemp(path.join(tmpdir(), "aegis-updates-api-"));
  process.env.AEGIS_UPDATES_DIR = dir;
  process.env.AEGIS_UPDATE_REPO = "test-owner/test-repo";
  resetUpdateCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify([release("99.0.0"), release("98.0.0")]), { status: 200, headers: { "content-type": "application/json" } })),
  );
  const admin = await createActiveAdmin("admin");
  adminId = admin.userId;
  await createActiveUser(admin.userId, "alice");
  adminHeaders = (await loginAs("admin", TEST_LOGIN_PASSWORD)).headers;
  userHeaders = (await loginAs("alice", TEST_LOGIN_PASSWORD)).headers;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  resetUpdateCache();
  if (originalUpdatesDir === undefined) delete process.env.AEGIS_UPDATES_DIR;
  else process.env.AEGIS_UPDATES_DIR = originalUpdatesDir;
  if (originalUpdateRepo === undefined) delete process.env.AEGIS_UPDATE_REPO;
  else process.env.AEGIS_UPDATE_REPO = originalUpdateRepo;
  await rm(dir, { recursive: true, force: true });
});

describe("admin updates API", () => {
  it("requires an administrator session", async () => {
    const anonGet = await readResponse(await adminUpdatesGet(apiRequest("/api/admin/updates")));
    expect(anonGet.status).toBe(401);
    const anonPost = await readResponse(await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", body: {} })));
    expect(anonPost.status).toBe(401);

    const userGet = await readResponse(await adminUpdatesGet(apiRequest("/api/admin/updates", { headers: userHeaders })));
    expect(userGet.status).toBe(403);
    const userPost = await readResponse(
      await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", headers: userHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(userPost.status).toBe(403);
  });

  it("returns update information to an administrator", async () => {
    const response = await readResponse<{ updateAvailable: boolean; latest: { version: string }; currentVersion: string; helper: { installed: boolean } }>(
      await adminUpdatesGet(apiRequest("/api/admin/updates?refresh=1", { headers: adminHeaders })),
    );
    expect(response.status).toBe(200);
    expect(response.body.updateAvailable).toBe(true);
    expect(response.body.latest.version).toBe("99.0.0");
    expect(response.body.currentVersion).toBe(APP_VERSION);
    expect(response.body.helper.installed).toBe(false);
  });

  it("requires re-authentication and a configured server helper to request an update", async () => {
    const wrongPassword = await readResponse(
      await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", headers: adminHeaders, body: { adminPassword: "wrong-password" } })),
    );
    expect(wrongPassword.status).toBe(403);
    expect(errorCode(wrongPassword.body)).toBe("REAUTH_REQUIRED");

    await getRedis().del(`aegis:rl:admin:reauth:${adminId}`);
    const noHelper = await readResponse(
      await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(noHelper.status).toBe(409);
    expect(errorCode(noHelper.body)).toBe("CONFLICT");
    await expect(readFile(path.join(dir, "request.json"))).rejects.toThrow();
  });

  it("writes one update request, records an audit event and rejects duplicates", async () => {
    await writeFile(path.join(dir, "helper.json"), '{"installed":true}\n');
    await getRedis().del(`aegis:rl:admin:reauth:${adminId}`);

    const created = await readResponse<{ request: { state: string; target: string; logs: string[] }; requestPending: boolean }>(
      await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(created.status).toBe(200);
    expect(created.body.request.state).toBe("requested");
    expect(created.body.request.target).toBe("v99.0.0");
    expect(created.body.request.logs).toEqual([]);
    expect(created.body.requestPending).toBe(true);

    const request = JSON.parse(await readFile(path.join(dir, "request.json"), "utf8")) as Record<string, unknown>;
    expect(request.target).toBe("v99.0.0");
    expect(request.adminId).toBe(adminId);

    const logs = await getDb().select().from(auditLog).where(eq(auditLog.action, "admin.update_requested"));
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorId).toBe(adminId);

    await getRedis().del(`aegis:rl:admin:reauth:${adminId}`);
    const duplicate = await readResponse(
      await adminUpdatesPost(apiRequest("/api/admin/updates", { method: "POST", headers: adminHeaders, body: { adminPassword: TEST_LOGIN_PASSWORD } })),
    );
    expect(duplicate.status).toBe(409);
    expect(errorCode(duplicate.body)).toBe("CONFLICT");

    const status = await readResponse<{ requestPending: boolean; request: { state: string } }>(
      await adminUpdatesGet(apiRequest("/api/admin/updates", { headers: adminHeaders })),
    );
    expect(status.status).toBe(200);
    expect(status.body.requestPending).toBe(true);
    expect(status.body.request.state).toBe("requested");
  });

  it("returns live update steps and logs from the server helper", async () => {
    const longLine = `10:00:05 ${'Сборка контейнеров '.repeat(40)}`;
    await writeFile(
      path.join(dir, "status.json"),
      JSON.stringify({
        id: "req-1",
        state: "running",
        target: "v99.0.0",
        fromVersion: APP_VERSION,
        toVersion: "99.0.0",
        step: "starting",
        error: "",
        logs: ["10:00:00 Скачивание релиза v99.0.0...", 42, "", "10:00:01 Архив скачан.", longLine],
        updatedAt: "2027-01-02T10:00:05Z",
      }),
    );

    const response = await readResponse<{ request: { state: string; step: string; logs: string[] }; requestPending: boolean }>(
      await adminUpdatesGet(apiRequest("/api/admin/updates", { headers: adminHeaders })),
    );
    expect(response.status).toBe(200);
    expect(response.body.requestPending).toBe(true);
    expect(response.body.request.state).toBe("running");
    expect(response.body.request.step).toBe("starting");
    expect(response.body.request.logs).toEqual([
      "10:00:00 Скачивание релиза v99.0.0...",
      "10:00:01 Архив скачан.",
      longLine.trim().slice(0, 300),
    ]);
  });

  it("rejects cross-origin update requests", async () => {
    const response = await readResponse(
      await adminUpdatesPost(
        apiRequest("/api/admin/updates", {
          method: "POST",
          headers: { ...Object.fromEntries(adminHeaders), origin: "https://evil.example" },
          body: { adminPassword: TEST_LOGIN_PASSWORD },
        }),
      ),
    );
    expect(response.status).toBe(403);
    expect(errorCode(response.body)).toBe("CSRF_REJECTED");
  });
});
