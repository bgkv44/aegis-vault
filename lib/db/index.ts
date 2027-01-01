import { drizzle } from "drizzle-orm/postgres-js";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/lib/db/schema";
import { getEnv } from "@/lib/env";

declare global {
  var __aegisPg: ReturnType<typeof postgres> | undefined;
  var __aegisDb: PostgresJsDatabase<typeof schema> | undefined;
  var __aegisAdminPg: ReturnType<typeof postgres> | undefined;
}

export function getSql(): ReturnType<typeof postgres> {
  if (!globalThis.__aegisPg) {
    globalThis.__aegisPg = postgres(getEnv().DATABASE_URL, {
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
  }
  return globalThis.__aegisPg;
}

/** Privileged pool used only for migrations/restores. Normal requests use getSql() with the limited app role. */
export function getAdminSql(): ReturnType<typeof postgres> {
  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) {
    throw new Error("ADMIN_DATABASE_URL is required for privileged database operations");
  }
  if (!globalThis.__aegisAdminPg) {
    globalThis.__aegisAdminPg = postgres(adminUrl, {
      max: 2,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
  }
  return globalThis.__aegisAdminPg;
}

export function getDb(): PostgresJsDatabase<typeof schema> {
  if (!globalThis.__aegisDb) {
    globalThis.__aegisDb = drizzle(getSql(), { schema });
  }
  return globalThis.__aegisDb;
}

/** Closes the shared pools. Used by scripts and tests. */
export async function closeDb(): Promise<void> {
  if (globalThis.__aegisPg) {
    const sql = globalThis.__aegisPg;
    globalThis.__aegisPg = undefined;
    globalThis.__aegisDb = undefined;
    await sql.end({ timeout: 5 });
  }
  if (globalThis.__aegisAdminPg) {
    const adminSql = globalThis.__aegisAdminPg;
    globalThis.__aegisAdminPg = undefined;
    await adminSql.end({ timeout: 5 });
  }
}

export type Database = PostgresJsDatabase<typeof schema>;
