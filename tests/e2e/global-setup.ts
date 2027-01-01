import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.test", override: true });
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";
process.env.APP_URL = baseURL;
process.env.BETTER_AUTH_URL = baseURL;

export default async function globalSetup(): Promise<void> {
  const { resetDatabase, createActiveAdmin } = await import("../helpers/db");
  const { closeDb } = await import("@/lib/db");
  const { getRedis } = await import("@/lib/redis");
  await resetDatabase();
  await createActiveAdmin("admin");
  await closeDb();
  try {
    await getRedis().quit();
  } catch {
    // ignore
  }
}
