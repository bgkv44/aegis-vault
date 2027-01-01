import { config as loadEnv } from "dotenv";
import path from "node:path";

loadEnv({ path: process.env.NODE_ENV === "test" ? ".env.test" : ".env.local" });

const { migrate } = await import("drizzle-orm/postgres-js/migrator");
const { drizzle } = await import("drizzle-orm/postgres-js");
const { default: postgres } = await import("postgres");
const { ensureAppDatabaseRole } = await import("@/lib/db/provision");
const { closeDb } = await import("@/lib/db");
const schema = await import("@/lib/db/schema");

async function main() {
  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) throw new Error("ADMIN_DATABASE_URL is required to run migrations");
  const adminSql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(adminSql, { schema }), {
      migrationsFolder: path.resolve(process.cwd(), "drizzle"),
    });
    await ensureAppDatabaseRole(adminSql, {
      appUser: process.env.POSTGRES_APP_USER ?? "vault_app",
      appPassword: process.env.POSTGRES_APP_PASSWORD,
    });
  } finally {
    await adminSql.end({ timeout: 5 });
  }
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error("Migration failed:", error instanceof Error ? error.message : error);
  await closeDb().catch(() => {});
  process.exit(1);
});
