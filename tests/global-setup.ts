import { config } from "dotenv";
import path from "node:path";

config({ path: ".env.test", override: true });

export default async function setup(): Promise<void> {
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { default: postgres } = await import("postgres");
  const { ensureAppDatabaseRole } = await import("@/lib/db/provision");
  const { closeDb } = await import("@/lib/db");
  const schema = await import("@/lib/db/schema");

  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) throw new Error("ADMIN_DATABASE_URL is required for test migrations");
  const adminSql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(adminSql, { schema }), { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
    await ensureAppDatabaseRole(adminSql, {
      appUser: process.env.POSTGRES_APP_USER ?? "vault_app",
      appPassword: process.env.POSTGRES_APP_PASSWORD,
    });
  } finally {
    await adminSql.end({ timeout: 5 });
  }
  await closeDb();
}
