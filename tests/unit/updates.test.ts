import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getUpdateStatus, requestUpdate, resetUpdateCache } from "@/lib/services/updates";
import { APP_VERSION } from "@/lib/version";

function release(version: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: `v${version}`,
    name: `Aegis Vault ${version}`,
    body: `## Changes\n- Update ${version}`,
    html_url: `https://github.com/test-owner/test-repo/releases/tag/v${version}`,
    published_at: "2027-01-02T10:00:00Z",
    draft: false,
    prerelease: false,
    ...extra,
  };
}

function mockGitHub(payload: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let dir: string;
const originalUpdatesDir = process.env.AEGIS_UPDATES_DIR;
const originalUpdateRepo = process.env.AEGIS_UPDATE_REPO;
const originalToken = process.env.GITHUB_TOKEN;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aegis-updates-"));
  process.env.AEGIS_UPDATES_DIR = dir;
  process.env.AEGIS_UPDATE_REPO = "test-owner/test-repo";
  delete process.env.GITHUB_TOKEN;
  resetUpdateCache();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  resetUpdateCache();
  if (originalUpdatesDir === undefined) delete process.env.AEGIS_UPDATES_DIR;
  else process.env.AEGIS_UPDATES_DIR = originalUpdatesDir;
  if (originalUpdateRepo === undefined) delete process.env.AEGIS_UPDATE_REPO;
  else process.env.AEGIS_UPDATE_REPO = originalUpdateRepo;
  if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = originalToken;
  await rm(dir, { recursive: true, force: true });
});

describe("updates service", () => {
  it("reports available releases newer than the installed version", async () => {
    const fetchMock = mockGitHub([release("9.9.0", { body: "## Added\n- New feature" }), release(APP_VERSION), release("1.0.0")]);
    const status = await getUpdateStatus({ refresh: true });
    expect(status.currentVersion).toBe(APP_VERSION);
    expect(status.repo).toBe("test-owner/test-repo");
    expect(status.latest?.version).toBe("9.9.0");
    expect(status.updateAvailable).toBe(true);
    expect(status.releases.map((item) => item.version)).toEqual(["9.9.0"]);
    expect(status.latest?.body).toContain("New feature");
    expect(status.check.state).toBe("ok");
    expect(status.helper.installed).toBe(false);
    expect(status.request).toBeNull();
    expect(status.manualCommand).toBe("sudo bash install.sh --update");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/test-owner/test-repo/releases?per_page=10");
    expect((init.headers as Record<string, string>).Accept).toBe("application/vnd.github+json");
  });

  it("returns an error state when GitHub cannot be reached", async () => {
    mockGitHub({ message: "boom" }, 500);
    const status = await getUpdateStatus({ refresh: true });
    expect(status.check.state).toBe("error");
    expect(status.updateAvailable).toBe(false);
    expect(status.latest).toBeNull();
    expect(status.check.error).toContain("GitHub");
  });

  it("ignores drafts, prereleases and non-version tags", async () => {
    mockGitHub([
      release("9.9.0", { draft: true }),
      release("9.8.0", { prerelease: true }),
      release("9.7.0", { tag_name: "nightly" }),
      release(APP_VERSION),
    ]);
    const status = await getUpdateStatus({ refresh: true });
    expect(status.latest?.version).toBe(APP_VERSION);
    expect(status.updateAvailable).toBe(false);
    expect(status.releases).toEqual([]);
  });

  it("requires the server helper and writes a single update request", async () => {
    mockGitHub([release("9.9.0")]);
    await expect(requestUpdate("admin-id")).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("не настроено") });

    await writeFile(path.join(dir, "helper.json"), '{"installed":true}\n');
    const status = await requestUpdate("admin-id");
    expect(status.request?.state).toBe("requested");
    expect(status.request?.target).toBe("v9.9.0");
    expect(status.requestPending).toBe(true);

    const request = JSON.parse(await readFile(path.join(dir, "request.json"), "utf8")) as Record<string, unknown>;
    expect(request.action).toBe("update");
    expect(request.target).toBe("v9.9.0");
    expect(request.adminId).toBe("admin-id");
    expect(typeof request.id).toBe("string");

    await expect(requestUpdate("admin-id")).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("уже выполняется") });
  });

  it("reads running, done and failed states from the server status file", async () => {
    mockGitHub([release("9.9.0")]);
    await writeFile(path.join(dir, "status.json"), JSON.stringify({ state: "running", target: "v9.9.0", step: "verifying", updatedAt: "2027-01-02T10:01:00Z" }));
    let status = await getUpdateStatus();
    expect(status.request?.state).toBe("running");
    expect(status.request?.step).toBe("verifying");
    expect(status.requestPending).toBe(true);

    await writeFile(path.join(dir, "status.json"), JSON.stringify({ state: "failed", target: "v9.9.0", error: "Checksum mismatch", updatedAt: "2027-01-02T10:02:00Z" }));
    status = await getUpdateStatus();
    expect(status.request?.state).toBe("failed");
    expect(status.request?.error).toBe("Checksum mismatch");
    expect(status.requestPending).toBe(false);

    await writeFile(path.join(dir, "status.json"), JSON.stringify({ state: "done", target: "v9.9.0", updatedAt: "2027-01-02T10:03:00Z" }));
    status = await getUpdateStatus();
    expect(status.request?.state).toBe("done");
    expect(status.requestPending).toBe(false);
  });

  it("refuses to request an update when the installed version is already latest", async () => {
    mockGitHub([release(APP_VERSION)]);
    await writeFile(path.join(dir, "helper.json"), '{"installed":true}\n');
    await expect(requestUpdate("admin-id")).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("последняя версия") });
  });
});
