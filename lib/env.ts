import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://127.0.0.1:3000"),
  BETTER_AUTH_URL: z.string().url().optional(),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  ADMIN_DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  TRUSTED_PROXY_IPS: z.string().optional(),
  ADMIN_USERNAME: z.string().min(1).max(32).default("admin"),
  SESSION_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  SESSION_UPDATE_AGE_MINUTES: z.coerce.number().int().min(1).max(1440).default(60),
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
      throw new Error(`Invalid environment configuration: ${fields}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** Test helper: clears the cached environment after process.env changes. */
export function resetEnvCache(): void {
  cached = null;
}

export function getAppUrl(): string {
  const env = getEnv();
  return (env.BETTER_AUTH_URL ?? env.APP_URL).replace(/\/$/, "");
}

export function isProduction(): boolean {
  return getEnv().NODE_ENV === "production";
}

export function trustedProxies(): string[] {
  return (getEnv().TRUSTED_PROXY_IPS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
