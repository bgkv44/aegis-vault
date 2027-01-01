import Redis from "ioredis";
import { getEnv } from "@/lib/env";

declare global {
  var __aegisRedis: Redis | undefined;
}

export function getRedis(): Redis {
  if (!globalThis.__aegisRedis) {
    const client = new Redis(getEnv().REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2500,
      enableReadyCheck: true,
      lazyConnect: false,
      retryStrategy(times) {
        return Math.min(times * 250, 2000);
      },
    });
    // ioredis emits connection errors as events. Consume them so a Redis outage
    // does not crash the process; callers handle failures explicitly.
    client.on("error", () => {});
    globalThis.__aegisRedis = client;
  }
  return globalThis.__aegisRedis;
}

export async function pingRedis(): Promise<{ ok: boolean; latencyMs: number }> {
  const started = Date.now();
  try {
    const redis = getRedis();
    const result = await withTimeout(redis.ping(), 2500);
    return { ok: result === "PONG", latencyMs: Date.now() - started };
  } catch {
    return { ok: false, latencyMs: Date.now() - started };
  }
}

/** Closes the shared client. Used by scripts and tests. */
export async function closeRedis(): Promise<void> {
  if (globalThis.__aegisRedis) {
    const redis = globalThis.__aegisRedis;
    globalThis.__aegisRedis = undefined;
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Redis operation timed out")), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("Redis operation failed"));
      },
    );
  });
}
