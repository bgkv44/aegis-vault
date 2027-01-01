// Production migration runner for the standalone Next.js image.
// It replicates drizzle-orm/postgres-js migrator behaviour using only the
// `postgres` package, which is included in the standalone server bundle.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const databaseUrl = process.env.ADMIN_DATABASE_URL;
if (!databaseUrl) {
  console.error("ADMIN_DATABASE_URL is required to run migrations");
  process.exit(1);
}

async function runFormatted(sql, format, ...args) {
  const placeholders = ["$1::text", ...args.map((_, index) => `$${index + 2}::text`)].join(", ");
  const rows = await sql.unsafe(`select format(${placeholders}) as stmt`, [format, ...args]);
  const statement = rows[0]?.stmt;
  if (!statement) throw new Error("Failed to format database role statement");
  await sql.unsafe(statement);
}

// Provisions the restricted runtime role. Migrations/restores keep using ADMIN_DATABASE_URL.
async function ensureAppDatabaseRole(sql) {
  const appUser = process.env.POSTGRES_APP_USER ?? "vault_app";
  const appPassword = process.env.POSTGRES_APP_PASSWORD;
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(appUser)) {
    throw new Error("POSTGRES_APP_USER contains invalid characters");
  }
  const exists = await sql`select exists(select 1 from pg_roles where rolname = ${appUser}) as exists`;
  if (!exists[0]?.exists) {
    if (!appPassword) throw new Error("POSTGRES_APP_PASSWORD is required to create the runtime database role");
    await runFormatted(
      sql,
      "create role %I login password %L nosuperuser nocreatedb nocreaterole noreplication nobypassrls",
      appUser,
      appPassword,
    );
  } else if (appPassword) {
    await runFormatted(
      sql,
      "alter role %I with login password %L nosuperuser nocreatedb nocreaterole noreplication nobypassrls",
      appUser,
      appPassword,
    );
  } else {
    await runFormatted(
      sql,
      "alter role %I with login nosuperuser nocreatedb nocreaterole noreplication nobypassrls",
      appUser,
    );
  }
  const database = await sql`select current_database() as name`;
  const dbName = database[0]?.name;
  if (!dbName) throw new Error("Failed to resolve current database");
  await runFormatted(sql, "revoke all privileges on database %I from %I", dbName, appUser);
  await runFormatted(sql, "grant connect on database %I to %I", dbName, appUser);
  await sql.unsafe("revoke create on schema public from public");
  await runFormatted(sql, "revoke create on schema public from %I", appUser);
  await runFormatted(sql, "grant usage on schema public to %I", appUser);
  await runFormatted(sql, "revoke all privileges on all tables in schema public from %I", appUser);
  await runFormatted(sql, "grant select, insert, update, delete on all tables in schema public to %I", appUser);
  await runFormatted(sql, "revoke all privileges on all sequences in schema public from %I", appUser);
  await runFormatted(sql, "grant usage, select on all sequences in schema public to %I", appUser);
  await runFormatted(
    sql,
    "alter default privileges in schema public grant select, insert, update, delete on tables to %I",
    appUser,
  );
  await runFormatted(
    sql,
    "alter default privileges in schema public grant usage, select on sequences to %I",
    appUser,
  );
}

function readMigrations(folder) {
  const journalPath = path.join(folder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) throw new Error(`Can't find ${journalPath}`);
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  return journal.entries.map((entry) => {
    const filePath = path.join(folder, `${entry.tag}.sql`);
    const query = fs.readFileSync(filePath, "utf8");
    return {
      tag: entry.tag,
      folderMillis: entry.when,
      hash: crypto.createHash("sha256").update(query).digest("hex"),
      statements: query
        .split("--> statement-breakpoint")
        .map((statement) => statement.trim())
        .filter(Boolean),
    };
  });
}

const migrations = readMigrations(path.resolve(process.cwd(), "drizzle"));
const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });

try {
  // Serialize migrations when more than one app replica starts at once.
  await sql`select pg_advisory_lock(728391042)`;
  await sql`create schema if not exists drizzle`;
  await sql`
    create table if not exists drizzle.__drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )
  `;
  const applied = await sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`;
  const lastApplied = applied[0] ? Number(applied[0].created_at) : 0;

  let count = 0;
  for (const migration of migrations) {
    if (lastApplied && lastApplied >= migration.folderMillis) continue;
    await sql.begin(async (tx) => {
      for (const statement of migration.statements) {
        await tx.unsafe(statement);
      }
      await tx`insert into drizzle.__drizzle_migrations ("hash", "created_at") values (${migration.hash}, ${migration.folderMillis})`;
    });
    count += 1;
    console.log(`[migrate] applied ${migration.tag}`);
  }
  console.log(`[migrate] database is up to date (${count} new migration(s))`);
  await ensureAppDatabaseRole(sql);
  console.log("[migrate] runtime database role is ready");
} finally {
  try {
    await sql`select pg_advisory_unlock(728391042)`;
  } catch {
    // ignore
  }
  await sql.end({ timeout: 5 });
}
