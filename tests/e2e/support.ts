import Redis from "ioredis";
import { config } from "dotenv";

config({ path: ".env.test" });

/** Clears the ephemeral admin re-authentication quota so E2E scenarios stay independent. */
export async function resetAdminReauthLimit(): Promise<void> {
  const url = process.env.REDIS_URL;
  if (!url) return;
  const redis = new Redis(url, { maxRetriesPerRequest: 1, connectTimeout: 2500, lazyConnect: true });
  try {
    await redis.connect();
    const keys = await redis.keys("aegis:rl:admin:reauth:*");
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}
