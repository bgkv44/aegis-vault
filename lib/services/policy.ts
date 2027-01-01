import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { securityPolicy } from "@/lib/db/schema";

export type SecurityPolicy = {
  vaultAutoLockMinutes: number;
  loginMaxAttempts: number;
  loginWindowMinutes: number;
  loginLockMinutes: number;
  updatedAt: Date;
};

const DEFAULT_POLICY = {
  id: 1,
  vaultAutoLockMinutes: 15,
  loginMaxAttempts: 5,
  loginWindowMinutes: 15,
  loginLockMinutes: 15,
};

export async function getPolicy(): Promise<SecurityPolicy> {
  const db = getDb();
  const rows = await db.select().from(securityPolicy).where(eq(securityPolicy.id, 1)).limit(1);
  let row = rows[0];
  if (!row) {
    const inserted = await db
      .insert(securityPolicy)
      .values(DEFAULT_POLICY)
      .onConflictDoNothing()
      .returning();
    row = inserted[0] ?? (await db.select().from(securityPolicy).where(eq(securityPolicy.id, 1)).limit(1))[0];
  }
  if (!row) throw new Error("Security policy unavailable");
  return {
    vaultAutoLockMinutes: row.vaultAutoLockMinutes,
    loginMaxAttempts: row.loginMaxAttempts,
    loginWindowMinutes: row.loginWindowMinutes,
    loginLockMinutes: row.loginLockMinutes,
    updatedAt: row.updatedAt,
  };
}

export async function updatePolicy(
  values: Partial<Pick<SecurityPolicy, "vaultAutoLockMinutes" | "loginMaxAttempts" | "loginWindowMinutes" | "loginLockMinutes">>,
  updatedBy: string,
): Promise<SecurityPolicy> {
  const db = getDb();
  await getPolicy();
  await db
    .update(securityPolicy)
    .set({ ...values, updatedBy })
    .where(eq(securityPolicy.id, 1));
  return getPolicy();
}
