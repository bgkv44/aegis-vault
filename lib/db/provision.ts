import type postgres from "postgres";

type Sql = ReturnType<typeof postgres>;

async function runFormatted(sql: Sql, format: string, ...args: string[]): Promise<void> {
  const placeholders = ["$1::text", ...args.map((_, index) => `$${index + 2}::text`)].join(", ");
  const params: string[] = [format, ...args];
  const rows = await sql.unsafe<Array<{ stmt: string }>>(`select format(${placeholders}) as stmt`, params);
  const statement = rows[0]?.stmt;
  if (!statement) throw new Error("Failed to format database role statement");
  await sql.unsafe(statement);
}

/**
 * Provisions or tightens the runtime application role.
 * The role is not a superuser, cannot create databases or roles, and receives only DML on existing
 * public tables/sequences. DDL stays with the migration/admin role. Idempotent.
 */
export async function ensureAppDatabaseRole(
  sql: Sql,
  options: { appUser: string; appPassword?: string },
): Promise<void> {
  const { appUser, appPassword } = options;
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(appUser)) {
    throw new Error("POSTGRES_APP_USER contains invalid characters");
  }

  const exists = await sql<Array<{ exists: boolean }>>`
    select exists(select 1 from pg_roles where rolname = ${appUser}) as exists
  `;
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

  const database = await sql<Array<{ name: string }>>`select current_database() as name`;
  const dbName = database[0]?.name;
  if (!dbName) throw new Error("Failed to resolve current database");

  // Start from no privileges, then grant only what the application needs at runtime.
  await runFormatted(sql, "revoke all privileges on database %I from %I", dbName, appUser);
  await runFormatted(sql, "grant connect on database %I to %I", dbName, appUser);
  await sql.unsafe("revoke create on schema public from public");
  await runFormatted(sql, "revoke create on schema public from %I", appUser);
  await runFormatted(sql, "grant usage on schema public to %I", appUser);

  await runFormatted(sql, "revoke all privileges on all tables in schema public from %I", appUser);
  await runFormatted(sql, "grant select, insert, update, delete on all tables in schema public to %I", appUser);
  await runFormatted(sql, "revoke all privileges on all sequences in schema public from %I", appUser);
  await runFormatted(sql, "grant usage, select on all sequences in schema public to %I", appUser);

  // Future migrations run as the admin role; grant the runtime role DML on new objects too.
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
