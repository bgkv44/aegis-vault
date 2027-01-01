import { describe, expect, it } from "vitest";
import { getAdminSql, getSql } from "@/lib/db";

const appRole = process.env.POSTGRES_APP_USER ?? "vault_app";

describe("security: least-privilege database role (F-06)", () => {
  it("runs normal application queries under a non-superuser role with DML only", async () => {
    const roles = await getSql()<
      Array<{
        role: string;
        superuser: boolean;
        createdb: boolean;
        createrole: boolean;
        replication: boolean;
        bypassrls: boolean;
      }>
    >`
      select
        rolname as role,
        rolsuper as superuser,
        rolcreatedb as createdb,
        rolcreaterole as createrole,
        rolreplication as replication,
        rolbypassrls as bypassrls
      from pg_roles
      where rolname = current_user
    `;
    const role = roles[0];
    expect(role?.role).toBe(appRole);
    expect(role?.superuser).toBe(false);
    expect(role?.createdb).toBe(false);
    expect(role?.createrole).toBe(false);
    expect(role?.replication).toBe(false);
    expect(role?.bypassrls).toBe(false);

    const privileges = await getSql()<
      Array<{
        createDb: boolean;
        createSchema: boolean;
        truncateUser: boolean;
        selectUser: boolean;
        insertUser: boolean;
        updateUser: boolean;
        deleteUser: boolean;
      }>
    >`
      select
        has_database_privilege(current_user, current_database(), 'CREATE') as "createDb",
        has_schema_privilege(current_user, 'public', 'CREATE') as "createSchema",
        has_table_privilege(current_user, 'public."user"', 'TRUNCATE') as "truncateUser",
        has_table_privilege(current_user, 'public."user"', 'SELECT') as "selectUser",
        has_table_privilege(current_user, 'public."user"', 'INSERT') as "insertUser",
        has_table_privilege(current_user, 'public."user"', 'UPDATE') as "updateUser",
        has_table_privilege(current_user, 'public."user"', 'DELETE') as "deleteUser"
    `;
    expect(privileges[0]).toEqual({
      createDb: false,
      createSchema: false,
      truncateUser: false,
      selectUser: true,
      insertUser: true,
      updateUser: true,
      deleteUser: true,
    });
  });

  it("denies schema changes and privileged restore settings to the runtime role", async () => {
    await expect(getSql().unsafe('create table "f06_runtime_ddl_probe" (id integer)')).rejects.toThrow(
      /permission denied/i,
    );
    await expect(getSql().unsafe("set session_replication_role = replica")).rejects.toThrow(
      /permission denied/i,
    );
  });

  it("keeps a separate privileged role for migrations and database restores", async () => {
    const admin = await getAdminSql()<Array<{ role: string }>>`
      select current_user as role
    `;
    expect(admin[0]?.role).toBeTruthy();
    expect(admin[0]?.role).not.toBe(appRole);

    const canRestore = await getAdminSql().begin(async (tx) => {
      await tx.unsafe("set local session_replication_role = replica");
      return true;
    });
    expect(canRestore).toBe(true);
  });
});
