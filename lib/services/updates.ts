import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Errors } from "@/lib/errors";
import { APP_VERSION, updateRepo } from "@/lib/version";

export type UpdateRelease = {
  version: string;
  tag: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string | null;
};

export type UpdateState = "requested" | "running" | "done" | "failed";

export type UpdateRequestState = {
  id: string | null;
  state: UpdateState;
  target: string;
  step: string | null;
  error: string | null;
  logs: string[];
  requestedAt: string | null;
  updatedAt: string | null;
};

export type UpdateStatus = {
  currentVersion: string;
  repo: string;
  repoUrl: string;
  latest: UpdateRelease | null;
  releases: UpdateRelease[];
  updateAvailable: boolean;
  check: { state: "ok" | "error"; checkedAt: string; error: string | null };
  helper: { installed: boolean };
  request: UpdateRequestState | null;
  requestPending: boolean;
  manualCommand: string;
};

type GitHubRelease = {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
};

const CACHE_MS = 10 * 60 * 1000;
const VERSION_TAG = /^v\d+\.\d+\.\d+$/;
const MAX_RELEASES = 10;
const MAX_NOTES = 8000;
const MAX_LOG_LINES = 120;
const MAX_LOG_LINE_LENGTH = 300;

let cache: { key: string; expiresAt: number; releases: UpdateRelease[] } | null = null;

export function resetUpdateCache(): void {
  cache = null;
}

function compareVersions(a: string, b: string): number {
  const left = a.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function mapRelease(raw: GitHubRelease): UpdateRelease | null {
  if (raw.draft === true || raw.prerelease === true) return null;
  if (typeof raw.tag_name !== "string" || !VERSION_TAG.test(raw.tag_name)) return null;
  const version = raw.tag_name.slice(1);
  return {
    version,
    tag: raw.tag_name,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 120) : `Aegis Vault ${version}`,
    body: typeof raw.body === "string" ? raw.body.slice(0, MAX_NOTES) : "",
    htmlUrl:
      typeof raw.html_url === "string" && raw.html_url.startsWith("https://github.com/")
        ? raw.html_url
        : `https://github.com/${updateRepo()}/releases/tag/${raw.tag_name}`,
    publishedAt: typeof raw.published_at === "string" ? raw.published_at : null,
  };
}

async function fetchReleases(refresh: boolean): Promise<UpdateRelease[]> {
  const repo = updateRepo();
  const now = Date.now();
  if (!refresh && cache && cache.key === repo && cache.expiresAt > now) return cache.releases;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "aegis-vault",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=${MAX_RELEASES}`, {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`GitHub API responded with ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("Unexpected GitHub response");
  const releases = (payload as GitHubRelease[])
    .map(mapRelease)
    .filter((release): release is UpdateRelease => release !== null)
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, MAX_RELEASES);
  cache = { key: repo, expiresAt: now + CACHE_MS, releases };
  return releases;
}

function updatesDir(): string {
  const configured = process.env.AEGIS_UPDATES_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), "updates");
}

type JsonObject = Record<string, unknown>;

async function readJsonFile(file: string): Promise<JsonObject | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonObject) : null;
  } catch {
    return null;
  }
}

function stringField(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function logLines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
    .map((line) => line.trim().slice(0, MAX_LOG_LINE_LENGTH))
    .slice(-MAX_LOG_LINES);
}

async function readHelperInstalled(): Promise<boolean> {
  const helper = await readJsonFile(path.join(updatesDir(), "helper.json"));
  return helper?.installed === true;
}

async function readUpdateRequest(): Promise<UpdateRequestState | null> {
  const dir = updatesDir();
  const pending = await readJsonFile(path.join(dir, "request.json"));
  if (pending && typeof pending.target === "string" && VERSION_TAG.test(pending.target)) {
    return {
      id: stringField(pending.id, 80),
      state: "requested",
      target: pending.target,
      step: null,
      error: null,
      logs: [],
      requestedAt: stringField(pending.requestedAt, 64),
      updatedAt: stringField(pending.requestedAt, 64),
    };
  }
  const status = await readJsonFile(path.join(dir, "status.json"));
  if (!status) return null;
  const state = status.state;
  if (state !== "requested" && state !== "running" && state !== "done" && state !== "failed") return null;
  const target = typeof status.target === "string" && VERSION_TAG.test(status.target) ? status.target : null;
  if (!target) return null;
  return {
    id: stringField(status.id, 80),
    state,
    target,
    step: stringField(status.step, 200),
    error: stringField(status.error, 500),
    logs: logLines(status.logs),
    requestedAt: stringField(status.requestedAt, 64),
    updatedAt: stringField(status.updatedAt, 64),
  };
}

export async function getUpdateStatus(options: { refresh?: boolean } = {}): Promise<UpdateStatus> {
  const checkedAt = new Date().toISOString();
  const repo = updateRepo();
  const helper = { installed: await readHelperInstalled() };
  const request = await readUpdateRequest();
  const requestPending = request?.state === "requested" || request?.state === "running";
  const base = {
    currentVersion: APP_VERSION,
    repo,
    repoUrl: `https://github.com/${repo}`,
    helper,
    request,
    requestPending,
    manualCommand: "sudo bash install.sh --update",
  };

  let releases: UpdateRelease[];
  try {
    releases = await fetchReleases(options.refresh === true);
  } catch (error) {
    console.error("updates.check_failed", error instanceof Error ? error.message : "unknown");
    return {
      ...base,
      latest: null,
      releases: [],
      updateAvailable: false,
      check: { state: "error", checkedAt, error: "Не удалось проверить обновления на GitHub. Проверьте сеть сервера и повторите." },
    };
  }

  const latest = releases[0] ?? null;
  const updateAvailable = latest ? compareVersions(latest.version, APP_VERSION) > 0 : false;
  const newer = releases.filter((release) => compareVersions(release.version, APP_VERSION) > 0).slice(0, 5);
  return {
    ...base,
    latest,
    releases: newer,
    updateAvailable,
    check: { state: "ok", checkedAt, error: null },
  };
}

export async function requestUpdate(adminId: string): Promise<UpdateStatus> {
  const releases = await fetchReleases(true).catch(() => {
    throw Errors.serviceUnavailable("Не удалось проверить обновления на GitHub");
  });
  const latest = releases[0] ?? null;
  if (!latest || compareVersions(latest.version, APP_VERSION) <= 0) {
    throw Errors.conflict("Установлена последняя версия");
  }
  if (!(await readHelperInstalled())) {
    throw Errors.conflict("Автоматическое обновление не настроено. Выполните на сервере: sudo bash install.sh --update");
  }
  const current = await readUpdateRequest();
  if (current && (current.state === "requested" || current.state === "running")) {
    throw Errors.conflict("Обновление уже выполняется");
  }

  const dir = updatesDir();
  const id = randomUUID();
  const request = {
    version: 1,
    id,
    action: "update",
    target: latest.tag,
    requestedAt: new Date().toISOString(),
    adminId,
  };
  const tmp = path.join(dir, `.request.${id}.tmp`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(tmp, `${JSON.stringify(request)}\n`, { encoding: "utf8", mode: 0o640 });
    await rename(tmp, path.join(dir, "request.json"));
  } catch (error) {
    console.error("updates.request_write_failed", error instanceof Error ? error.message : "unknown");
    throw Errors.serviceUnavailable("Не удалось создать запрос на обновление");
  }
  return getUpdateStatus();
}
