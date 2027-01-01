import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const PROJECT_ROOT = process.cwd();
const INSTALLER = path.join(PROJECT_ROOT, "install.sh");
const workdirs: string[] = [];

afterEach(async () => {
  while (workdirs.length > 0) {
    const dir = workdirs.pop()!;
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

async function makeWorkdir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "aegis-installer-"));
  workdirs.push(dir);
  await copyFile(INSTALLER, path.join(dir, "install.sh"));
  await mkdir(path.join(dir, "scripts"), { recursive: true });
  for (const file of [
    "docker-compose.yml",
    "Dockerfile",
    "Caddyfile",
    "scripts/docker-entrypoint.sh",
    "scripts/bootstrap-admin-prod.mjs",
  ]) {
    await writeFile(path.join(dir, file), "");
  }
  return dir;
}

function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.DOMAIN;
  delete env.ACME_EMAIL;
  delete env.ADMIN_USERNAME;
  delete env.FAKE_DOCKER_LOG;
  delete env.FAKE_HEALTH_STATUS;
  delete env.FAKE_UP_FAIL;
  delete env.FAKE_ADMIN_MODE;
  delete env.FAKE_DNS_EMPTY;
  delete env.FAKE_HTTPS_FAIL;
  delete env.FAKE_CURL_FAIL;
  delete env.HTTPS_TIMEOUT_SECONDS;
  Object.assign(env, extra);
  return env;
}

type RunResult = { status: number | null; stdout: string; stderr: string };

function runInstaller(
  dir: string,
  args: string[],
  options: { env?: Record<string, string>; fake?: boolean } = {},
): RunResult {
  const script = options.fake ? "source ./fake-commands.sh; source ./install.sh" : "source ./install.sh";
  const result = spawnSync("bash", ["-c", script, "installer-test", ...args], {
    cwd: dir,
    encoding: "utf8",
    input: "",
    env: cleanEnv(options.env),
  });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseEnv(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index <= 0) continue;
    result[line.slice(0, index)] = line.slice(index + 1);
  }
  return result;
}

async function writeFakeCommands(dir: string, logFile: string): Promise<void> {
  await writeFile(
    path.join(dir, "fake-commands.sh"),
    `docker() {
  printf 'docker %s\\n' "$*" >> "$FAKE_DOCKER_LOG"
  if [ "\${1:-}" = "compose" ]; then
    case "$*" in
      *"compose version"*) echo "Docker Compose version v2.29.0" ;;
      *"ps -q app"*) echo "appcontainer" ;;
      *"exec -T app node /app/scripts/bootstrap-admin-prod.mjs"*)
        if [ "\${FAKE_ADMIN_MODE:-new}" = "exists" ]; then
          echo "Administrator already exists: admin. Use the admin panel to issue a new link."
        else
          echo "Administrator created. Open this one-time link to set the login and master passwords:"
          echo "https://\${DOMAIN}/invite/OneTimeToken123"
          echo "The link expires at 2027-01-03T00:00:00.000Z and can be used once."
        fi
        ;;
      *"up -d --build"*)
        if [ "\${FAKE_UP_FAIL:-0}" = "1" ]; then
          echo "up failed" >&2
          return 1
        fi
        echo "Started"
        ;;
      *"logs"*) return 0 ;;
      *"config --quiet"*) return 0 ;;
    esac
    return 0
  fi
  if [ "\${1:-}" = "inspect" ]; then
    echo "\${FAKE_HEALTH_STATUS:-healthy}"
    return 0
  fi
  return 0
}
curl() {
  if [ "\${FAKE_CURL_FAIL:-0}" = "1" ]; then return 22; fi
  if [ "\${FAKE_HTTPS_FAIL:-0}" = "1" ]; then return 22; fi
  return 0
}
getent() {
  if [ "\${FAKE_DNS_EMPTY:-0}" = "1" ]; then return 0; fi
  printf '203.0.113.10 STREAM\\n'
}
ss() { return 0; }
unzip() { return 0; }
id() {
  if [ "\${1:-}" = "-u" ]; then echo 0; else echo root; fi
}
export FAKE_DOCKER_LOG="${logFile}"
`,
  );
}

describe("install.sh", () => {
  it("has valid bash syntax", () => {
    const result = spawnSync("bash", ["-n", INSTALLER], { cwd: PROJECT_ROOT, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  });

  it("creates .env and a backup key with all secrets generated and matching URLs", async () => {
    const dir = await makeWorkdir();
    const run = runInstaller(dir, [
      "--configure-only",
      "--domain",
      "https://Vault.Example.com/",
      "--email",
      "Admin@Example.com",
    ]);
    expect(run.status, run.stderr).toBe(0);

    const env = parseEnv(await readFile(path.join(dir, ".env"), "utf8"));
    expect(env.NODE_ENV).toBe("production");
    expect(env.DOMAIN).toBe("vault.example.com");
    expect(env.APP_URL).toBe("https://vault.example.com");
    expect(env.BETTER_AUTH_URL).toBe("https://vault.example.com");
    expect(env.ACME_EMAIL).toBe("Admin@Example.com");
    expect(env.SESSION_MAX_AGE_HOURS).toBe("12");
    expect(env.SESSION_UPDATE_AGE_MINUTES).toBe("60");
    expect(env.POSTGRES_USER).toBe("vault");
    expect(env.POSTGRES_DB).toBe("vault");
    expect(env.POSTGRES_APP_USER).toBe("vault_app");
    expect(env.TRUSTED_PROXY_IPS).toBe("172.28.0.2");
    expect(env.ADMIN_USERNAME).toBe("admin");
    expect(env.BACKUP_ENCRYPTION_KEY_FILE).toBe("./secrets/backup_key");
    expect(env.BACKUP_KEEP_DAYS).toBe("14");

    expect(env.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    expect(env.POSTGRES_APP_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    expect(env.REDIS_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    expect(env.BETTER_AUTH_SECRET).toMatch(/^[0-9a-f]{96}$/);
    expect(env.PROXY_SHARED_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(env.ADMIN_DATABASE_URL).toBe(
      `postgres://vault:${env.POSTGRES_PASSWORD}@postgres:5432/vault`,
    );
    expect(env.DATABASE_URL).toBe(
      `postgres://vault_app:${env.POSTGRES_APP_PASSWORD}@postgres:5432/vault`,
    );
    expect(env.REDIS_URL).toBe(`redis://:${env.REDIS_PASSWORD}@redis:6379/0`);

    const key = (await readFile(path.join(dir, "secrets", "backup_key"), "utf8")).trim();
    expect(key).toMatch(/^[0-9a-f]{96}$/);
    const secrets = [
      env.POSTGRES_PASSWORD,
      env.POSTGRES_APP_PASSWORD,
      env.REDIS_PASSWORD,
      env.BETTER_AUTH_SECRET,
      env.PROXY_SHARED_SECRET,
      key,
    ];
    expect(new Set(secrets).size).toBe(secrets.length);

    if (process.platform !== "win32") {
      expect((await stat(path.join(dir, ".env"))).mode & 0o777).toBe(0o600);
      expect((await stat(path.join(dir, "secrets", "backup_key"))).mode & 0o777).toBe(0o640);
    }
  });

  it("uses the default Let's Encrypt email when it is not provided", async () => {
    const dir = await makeWorkdir();
    const run = runInstaller(dir, ["--configure-only", "--domain", "vault.example.com"]);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("Using default Let's Encrypt email: admin@vault.example.com");
    const env = parseEnv(await readFile(path.join(dir, ".env"), "utf8"));
    expect(env.ACME_EMAIL).toBe("admin@vault.example.com");
  });

  it("keeps .env and the backup key unchanged on a repeated run", async () => {
    const dir = await makeWorkdir();
    const first = runInstaller(dir, ["--configure-only", "--domain", "vault.example.com", "--email", "admin@example.com"]);
    expect(first.status, first.stderr).toBe(0);
    const envBefore = await readFile(path.join(dir, ".env"), "utf8");
    const keyBefore = await readFile(path.join(dir, "secrets", "backup_key"), "utf8");

    const second = runInstaller(dir, ["--configure-only", "--domain", "other.example.com"]);
    expect(second.status, second.stderr).toBe(0);
    expect(second.stderr).toContain("Existing .env uses domain vault.example.com");
    expect(second.stdout).toContain("Using existing .env (domain: vault.example.com)");
    expect(await readFile(path.join(dir, ".env"), "utf8")).toBe(envBefore);
    expect(await readFile(path.join(dir, "secrets", "backup_key"), "utf8")).toBe(keyBefore);
  });

  it("accepts DOMAIN from the environment and a custom admin username", async () => {
    const dir = await makeWorkdir();
    const run = runInstaller(dir, ["--configure-only", "--admin-username", "Ops.Admin"], {
      env: { DOMAIN: "env.example.org" },
    });
    expect(run.status, run.stderr).toBe(0);
    const env = parseEnv(await readFile(path.join(dir, ".env"), "utf8"));
    expect(env.DOMAIN).toBe("env.example.org");
    expect(env.APP_URL).toBe("https://env.example.org");
    expect(env.ADMIN_USERNAME).toBe("ops.admin");
    expect(env.ACME_EMAIL).toBe("admin@env.example.org");
  });

  it("rejects an invalid domain, invalid email and a missing domain without creating files", async () => {
    const dir = await makeWorkdir();

    const badDomain = runInstaller(dir, ["--configure-only", "--domain", "bad domain"]);
    expect(badDomain.status).not.toBe(0);
    expect(badDomain.stderr).toContain("Invalid domain");
    await expect(readFile(path.join(dir, ".env"))).rejects.toThrow();

    const badEmail = runInstaller(dir, [
      "--configure-only",
      "--domain",
      "vault.example.com",
      "--email",
      "not-an-email",
    ]);
    expect(badEmail.status).not.toBe(0);
    expect(badEmail.stderr).toContain("Invalid email");
    await expect(readFile(path.join(dir, ".env"))).rejects.toThrow();

    const noDomain = runInstaller(dir, ["--configure-only"]);
    expect(noDomain.status).not.toBe(0);
    expect(noDomain.stderr).toContain("Domain is required");
    await expect(readFile(path.join(dir, ".env"))).rejects.toThrow();
  });

  it("does not write anything during --dry-run", async () => {
    const dir = await makeWorkdir();
    const run = runInstaller(dir, ["--dry-run", "--domain", "vault.example.com"]);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("Dry run: no files or containers were changed.");
    expect(run.stdout).toContain("https://vault.example.com");
    await expect(readFile(path.join(dir, ".env"))).rejects.toThrow();
    await expect(readdir(path.join(dir, "secrets"))).rejects.toThrow();
  });

  it("backs up a local .env and creates a production .env instead", async () => {
    const dir = await makeWorkdir();
    const localEnv = [
      "NODE_ENV=production",
      "APP_URL=http://localhost:3000",
      "DOMAIN=localhost",
      "ACME_EMAIL=admin@example.com",
      "POSTGRES_PASSWORD=local-secret",
      "",
    ].join("\n");
    await writeFile(path.join(dir, ".env"), localEnv);

    const run = runInstaller(dir, ["--configure-only", "--domain", "vault.example.com", "--email", "admin@example.com"]);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("Existing .env was saved as .env.local-backup-");

    const env = parseEnv(await readFile(path.join(dir, ".env"), "utf8"));
    expect(env.DOMAIN).toBe("vault.example.com");
    expect(env.APP_URL).toBe("https://vault.example.com");
    expect(env.POSTGRES_PASSWORD).not.toBe("local-secret");

    const backups = (await readdir(dir)).filter((file) => file.startsWith(".env.local-backup-"));
    expect(backups).toHaveLength(1);
    expect(await readFile(path.join(dir, backups[0]!), "utf8")).toBe(localEnv);
  });

  it("fills secrets in a template .env with placeholders and keeps its real domain", async () => {
    const dir = await makeWorkdir();
    await writeFile(
      path.join(dir, ".env"),
      [
        "NODE_ENV=production",
        "APP_URL=https://my.vault.example.org",
        "DOMAIN=my.vault.example.org",
        "ACME_EMAIL=ops@example.org",
        "BETTER_AUTH_SECRET=replace-with-at-least-32-random-bytes-base64url",
        "POSTGRES_PASSWORD=replace-with-a-long-random-password",
        "BACKUP_ENCRYPTION_KEY_FILE=./secrets/backup_key",
        "",
      ].join("\n"),
    );

    const run = runInstaller(dir, ["--configure-only"]);
    expect(run.status, run.stderr).toBe(0);
    const env = parseEnv(await readFile(path.join(dir, ".env"), "utf8"));
    expect(env.DOMAIN).toBe("my.vault.example.org");
    expect(env.APP_URL).toBe("https://my.vault.example.org");
    expect(env.ACME_EMAIL).toBe("ops@example.org");
    expect(env.BETTER_AUTH_SECRET).toMatch(/^[0-9a-f]{96}$/);
    expect(env.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{48}$/);
    const backups = (await readdir(dir)).filter((file) => file.startsWith(".env.local-backup-"));
    expect(backups).toHaveLength(1);
  });

  it("runs the full deployment flow, prints the admin link and uses the expected docker commands", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const run = runInstaller(dir, ["--domain", "vault.example.com", "--email", "admin@example.com"], {
      fake: true,
    });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain("https://vault.example.com/invite/OneTimeToken123");
    expect(run.stdout).toContain("Aegis Vault is running");
    expect(run.stdout).toContain("Config: ");

    const log = await readFile(logFile, "utf8");
    expect(log).toContain("docker compose -f docker-compose.yml config --quiet");
    expect(log).toContain("docker compose -f docker-compose.yml up -d --build");
    expect(log).toContain("docker compose -f docker-compose.yml exec -T app node /app/scripts/bootstrap-admin-prod.mjs admin");
    expect(await readFile(path.join(dir, ".env"), "utf8")).toContain("DOMAIN=vault.example.com");
  });

  it("reports an existing administrator without printing an invite link", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const run = runInstaller(dir, ["--domain", "vault.example.com"], {
      fake: true,
      env: { FAKE_ADMIN_MODE: "exists" },
    });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain("Administrator already exists: admin");
    expect(run.stdout).not.toContain("/invite/");
  });

  it("stops with a clear error when the domain does not resolve", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const run = runInstaller(dir, ["--domain", "vault.example.com"], {
      fake: true,
      env: { FAKE_DNS_EMPTY: "1" },
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("does not resolve yet");
    const log = await readFile(logFile, "utf8");
    expect(log).not.toContain("up -d --build");

    const skipped = runInstaller(dir, ["--domain", "vault.example.com", "--skip-dns-check"], {
      fake: true,
      env: { FAKE_DNS_EMPTY: "1" },
    });
    expect(skipped.status, `${skipped.stdout}\n${skipped.stderr}`).toBe(0);
  });

  it("shows the retry command and continues when the HTTPS certificate is not ready", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const run = runInstaller(dir, ["--domain", "vault.example.com"], {
      fake: true,
      env: { FAKE_HTTPS_FAIL: "1", HTTPS_TIMEOUT_SECONDS: "0" },
    });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stderr).toContain("HTTPS certificate for vault.example.com is not ready yet");
    expect(run.stderr).toContain("sudo bash install.sh --retry-cert");
    expect(run.stdout).toContain("https://vault.example.com/invite/OneTimeToken123");
    expect(run.stdout).toContain("Aegis Vault is started, but HTTPS is not ready yet");
    expect(run.stdout).toContain("HTTPS certificate is not issued yet");
    expect(run.stdout).toContain("sudo bash install.sh --retry-cert");

    const log = await readFile(logFile, "utf8");
    expect(log).toContain("up -d --build");
    expect(log).toContain("bootstrap-admin-prod.mjs admin");
  });

  it("retries the certificate with --retry-cert and finishes the installation", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const configure = runInstaller(dir, [
      "--configure-only",
      "--domain",
      "vault.example.com",
      "--email",
      "admin@example.com",
    ]);
    expect(configure.status, configure.stderr).toBe(0);
    const envBefore = await readFile(path.join(dir, ".env"), "utf8");

    const retry = runInstaller(dir, ["--retry-cert"], { fake: true });
    expect(retry.status, `${retry.stdout}\n${retry.stderr}`).toBe(0);
    expect(retry.stdout).toContain("Retrying the HTTPS certificate for vault.example.com");
    expect(retry.stdout).toContain("Restarting Caddy to request the certificate again");
    expect(retry.stdout).toContain("HTTPS is ready.");
    expect(retry.stdout).toContain("Aegis Vault is running");
    expect(retry.stdout).not.toContain("--retry-cert");
    expect(await readFile(path.join(dir, ".env"), "utf8")).toBe(envBefore);

    const log = await readFile(logFile, "utf8");
    expect(log).toContain("docker compose -f docker-compose.yml up -d\n");
    expect(log).toContain("docker compose -f docker-compose.yml restart caddy");
    expect(log).toContain("bootstrap-admin-prod.mjs admin");
  });

  it("prints the retry command and fails when --retry-cert still cannot get HTTPS", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const configure = runInstaller(dir, ["--configure-only", "--domain", "vault.example.com"]);
    expect(configure.status, configure.stderr).toBe(0);

    const retry = runInstaller(dir, ["--retry-cert"], {
      fake: true,
      env: { FAKE_HTTPS_FAIL: "1", HTTPS_TIMEOUT_SECONDS: "0" },
    });
    expect(retry.status).not.toBe(0);
    expect(retry.stderr).toContain("HTTPS certificate for vault.example.com is not ready yet");
    expect(retry.stderr).toContain("sudo bash install.sh --retry-cert");
    expect(retry.stderr).toContain("HTTPS is still not ready");
    expect(retry.stdout).not.toContain("/invite/");

    const log = await readFile(logFile, "utf8");
    expect(log).toContain("restart caddy");
  });

  it("requires an existing .env for --retry-cert and documents the flag in --help", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const missing = runInstaller(dir, ["--retry-cert"], { fake: true });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("No .env found");

    const help = runInstaller(dir, ["--help"], { fake: true });
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("--retry-cert");
    expect(help.stdout).toContain("--update");
    expect(help.stdout).toContain("--apply-update");
  });

  it("handles update modes: no request, invalid request, download failure and missing release", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const noRequest = runInstaller(dir, ["--apply-update"], { fake: true });
    expect(noRequest.status, noRequest.stderr).toBe(0);
    expect(noRequest.stdout).toContain("No update request found");

    const updatesDir = path.join(dir, "updates");
    await mkdir(updatesDir, { recursive: true });
    await writeFile(path.join(updatesDir, "request.json"), JSON.stringify({ action: "update", target: "bad-target" }));
    const invalid = runInstaller(dir, ["--apply-update"], { fake: true });
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain("Invalid update request");
    await expect(readFile(path.join(updatesDir, "request.json"))).rejects.toThrow();
    const invalidStatus = JSON.parse(await readFile(path.join(updatesDir, "status.json"), "utf8")) as { state: string };
    expect(invalidStatus.state).toBe("failed");

    const configure = runInstaller(dir, ["--configure-only", "--domain", "vault.example.com"]);
    expect(configure.status, configure.stderr).toBe(0);
    await writeFile(
      path.join(updatesDir, "request.json"),
      JSON.stringify({ version: 1, id: "test-request", action: "update", target: "v9.9.9", requestedAt: "2027-01-02T10:00:00Z" }),
    );
    const failedDownload = runInstaller(dir, ["--apply-update"], { fake: true, env: { FAKE_CURL_FAIL: "1" } });
    expect(failedDownload.status).not.toBe(0);
    expect(failedDownload.stderr).toContain("Could not download release asset AegisVault-9.9.9.zip");
    await expect(readFile(path.join(updatesDir, "request.json"))).rejects.toThrow();
    const failedStatus = JSON.parse(await readFile(path.join(updatesDir, "status.json"), "utf8")) as {
      state: string;
      target: string;
      id: string;
      error: string;
    };
    expect(failedStatus.state).toBe("failed");
    expect(failedStatus.target).toBe("v9.9.9");
    expect(failedStatus.id).toBe("test-request");
    expect(failedStatus.error).toContain("Could not download release asset");

    const manual = runInstaller(dir, ["--update"], { fake: true, env: { FAKE_CURL_FAIL: "1" } });
    expect(manual.status).not.toBe(0);
    expect(manual.stderr).toContain("Could not fetch the latest release from GitHub");
  });

  it("fails with diagnostics when containers do not start or the app is unhealthy", async () => {
    const dir = await makeWorkdir();
    const logFile = path.join(dir, "docker.log");
    await writeFakeCommands(dir, logFile);

    const upFailed = runInstaller(dir, ["--domain", "vault.example.com"], {
      fake: true,
      env: { FAKE_UP_FAIL: "1" },
    });
    expect(upFailed.status).not.toBe(0);
    expect(upFailed.stderr).toContain("Could not start Aegis Vault with Docker Compose");
    expect(upFailed.stdout).not.toContain("/invite/");

    const unhealthy = runInstaller(dir, ["--domain", "vault.example.com"], {
      fake: true,
      env: { FAKE_HEALTH_STATUS: "unhealthy" },
    });
    expect(unhealthy.status).not.toBe(0);
    expect(unhealthy.stderr).toContain("application container became unhealthy");
    expect(unhealthy.stdout).not.toContain("/invite/");
  });
});
