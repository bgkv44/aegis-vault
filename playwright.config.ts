import { defineConfig, devices } from "@playwright/test";
import { config as loadEnv } from "dotenv";

const parsed = loadEnv({ path: ".env.test", override: false }).parsed ?? {};
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

process.env.E2E_BASE_URL = baseURL;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${PORT}`,
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      APP_URL: baseURL,
      BETTER_AUTH_URL: baseURL,
      DATABASE_URL: parsed.DATABASE_URL ?? "",
      REDIS_URL: parsed.REDIS_URL ?? "",
      BETTER_AUTH_SECRET: parsed.BETTER_AUTH_SECRET ?? "",
      TRUSTED_PROXY_IPS: parsed.TRUSTED_PROXY_IPS ?? "127.0.0.1,::1",
      ADMIN_USERNAME: "admin",
      SESSION_MAX_AGE_HOURS: "12",
      SESSION_UPDATE_AGE_MINUTES: "60",
      NODE_ENV: "development",
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
