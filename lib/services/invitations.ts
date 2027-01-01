import { randomBytes, createHash } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { invitation, user } from "@/lib/db/schema";
import { getAppUrl } from "@/lib/env";
import { Errors } from "@/lib/errors";

export type InvitationPurpose = "activate" | "reset";

export const INVITE_TTL_HOURS: Record<InvitationPurpose, number> = {
  activate: 48,
  reset: 24,
};

export function hashInvitationToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

export function inviteUrlFor(rawToken: string): string {
  return `${getAppUrl()}/invite/${rawToken}`;
}

export async function createInvitation(params: {
  userId: string;
  createdBy: string | null;
  purpose: InvitationPurpose;
}): Promise<{ token: string; url: string; expiresAt: Date }> {
  const db = getDb();
  const rawToken = generateInvitationToken();
  const tokenHash = hashInvitationToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS[params.purpose] * 60 * 60 * 1000);

  // Invalidate all previously issued, unused invitations for this user.
  await db
    .update(invitation)
    .set({ usedAt: new Date() })
    .where(and(eq(invitation.userId, params.userId), isNull(invitation.usedAt)));

  await db.insert(invitation).values({
    userId: params.userId,
    tokenHash,
    purpose: params.purpose,
    createdBy: params.createdBy,
    expiresAt,
  });

  return { token: rawToken, url: inviteUrlFor(rawToken), expiresAt };
}

export type InvitationInfo = {
  valid: boolean;
  purpose?: InvitationPurpose;
  username?: string;
  userId?: string;
  expiresAt?: string;
};

export async function getInvitationInfo(rawToken: string): Promise<InvitationInfo> {
  if (!rawToken || rawToken.length < 32 || rawToken.length > 200) return { valid: false };
  const db = getDb();
  const rows = await db
    .select({
      purpose: invitation.purpose,
      expiresAt: invitation.expiresAt,
      usedAt: invitation.usedAt,
      userId: user.id,
      username: user.username,
      name: user.name,
    })
    .from(invitation)
    .innerJoin(user, eq(user.id, invitation.userId))
    .where(eq(invitation.tokenHash, hashInvitationToken(rawToken)))
    .limit(1);
  const row = rows[0];
  if (!row) return { valid: false };
  if (row.usedAt || row.expiresAt.getTime() <= Date.now()) return { valid: false };
  return {
    valid: true,
    purpose: row.purpose,
    username: row.username ?? row.name,
    userId: row.userId,
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** Removes expired, unused invitations. */
export async function cleanupInvitations(): Promise<void> {
  const db = getDb();
  await db
    .delete(invitation)
    .where(and(isNull(invitation.usedAt), sql`${invitation.expiresAt} < now()`));
}

export function assertInvitationTokenShape(rawToken: string): void {
  if (!/^[A-Za-z0-9_-]{32,200}$/.test(rawToken)) {
    throw Errors.badRequest("Некорректная ссылка приглашения");
  }
}

/** Used by tests and scripts. */
export async function findActiveInvitation(rawToken: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.tokenHash, hashInvitationToken(rawToken)),
        isNull(invitation.usedAt),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
