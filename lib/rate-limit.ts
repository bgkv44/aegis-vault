import { createHash } from "node:crypto";
import { getRedis, withTimeout } from "@/lib/redis";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfter: number;
  unavailable?: boolean;
};

const FIXED_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

/**
 * Atomic fixed-window counter. Redis is authoritative: if it is unavailable,
 * callers fail closed (allowed=false, unavailable=true).
 */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  try {
    const redis = getRedis();
    const result = (await withTimeout(
      redis.eval(FIXED_WINDOW_LUA, 1, `aegis:rl:${key}`, String(windowSeconds)),
      2500,
    )) as [number, number];
    const count = Number(result[0]);
    const ttl = Math.max(Number(result[1]), 1);
    return {
      allowed: count <= limit,
      remaining: Math.max(limit - count, 0),
      retryAfter: count <= limit ? 0 : ttl,
    };
  } catch {
    return { allowed: false, remaining: 0, retryAfter: windowSeconds, unavailable: true };
  }
}

function accountKey(username: string): string {
  const normalized = username.trim().toLowerCase();
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

export async function getLoginLockRemaining(username: string): Promise<number> {
  try {
    const redis = getRedis();
    const ttl = await withTimeout(redis.ttl(`aegis:login:lock:${accountKey(username)}`), 2500);
    return ttl > 0 ? ttl : 0;
  } catch {
    // Fail closed: a caller that cannot check the lock must not authenticate.
    return -1;
  }
}

export async function registerLoginFailure(
  username: string,
  maxAttempts: number,
  windowSeconds: number,
  lockSeconds: number,
): Promise<{ locked: boolean; retryAfter: number; attempts: number; unavailable?: boolean }> {
  try {
    const redis = getRedis();
    const id = accountKey(username);
    const failKey = `aegis:login:fail:${id}`;
    const lockKey = `aegis:login:lock:${id}`;
    const results = (await withTimeout(
      redis
        .multi()
        .incr(failKey)
        .expire(failKey, windowSeconds, "NX")
        .ttl(failKey)
        .exec(),
      2500,
    )) as Array<[Error | null, unknown]>;
    const failed = results.find(([error]) => error);
    if (failed?.[0]) throw failed[0];
    const attempts = Number(results[0]?.[1] ?? 0);
    if (attempts >= maxAttempts) {
      await withTimeout(redis.set(lockKey, "1", "EX", lockSeconds), 2500);
      await withTimeout(redis.del(failKey), 2500);
      return { locked: true, retryAfter: lockSeconds, attempts };
    }
    return { locked: false, retryAfter: 0, attempts };
  } catch {
    return { locked: true, retryAfter: lockSeconds, attempts: 0, unavailable: true };
  }
}

export async function clearLoginFailures(username: string): Promise<void> {
  try {
    const redis = getRedis();
    const id = accountKey(username);
    await withTimeout(redis.del(`aegis:login:fail:${id}`, `aegis:login:lock:${id}`), 2500);
  } catch {
    // Best effort cleanup; lock expiry is still enforced by Redis TTL.
  }
}

/**
 * Better Auth custom rate-limit storage. Keys are scoped by Better Auth.
 */
export const betterAuthRateLimitStorage = {
  async consume(
    key: string,
    rule: { window: number; max: number },
  ): Promise<{ allowed: boolean; retryAfter: number | null }> {
    const result = await consumeRateLimit(`ba:${key}`, rule.max, rule.window);
    return {
      allowed: result.allowed,
      retryAfter: result.allowed ? null : result.retryAfter,
    };
  },
};
