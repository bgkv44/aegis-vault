// Production one-time administrator bootstrap for the standalone Docker image.
// Usage: docker compose exec app node /app/scripts/bootstrap-admin-prod.mjs [username]
// Creates a pending admin account and prints a one-time activation link.
// The activation page then lets the admin set the login password and the
// client-side-encrypted vault master password/recovery key.
import crypto from "node:crypto";
import { hash } from "@node-rs/argon2";
import postgres from "postgres";

const rawUsername = (process.argv[2] ?? process.env.ADMIN_USERNAME ?? "admin").trim().toLowerCase();
if (!/^[a-z0-9._-]{3,32}$/.test(rawUsername)) {
  console.error("Username must be 3-32 characters: letters, digits, dot, dash or underscore.");
  process.exit(1);
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const appUrl = (process.env.BETTER_AUTH_URL ?? process.env.APP_URL ?? "").replace(/\/$/, "");
if (!appUrl) {
  console.error("APP_URL or BETTER_AUTH_URL is required to build the activation link");
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });

try {
  const existing = await sql`select id, username from "user" where role = 'admin' limit 1`;
  if (existing.length > 0) {
    console.log(`Administrator already exists: ${existing[0].username}. Use the admin panel to issue a new link.`);
    process.exit(0);
  }

  const userId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const email = `${rawUsername}@vault.local`;
  // Unusable random password until the one-time activation link is opened.
  const randomPassword = crypto.randomBytes(32).toString("base64url");
  const passwordHash = await hash(randomPassword, {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    outputLen: 32,
  });
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  await sql.begin(async (tx) => {
    await tx`
      insert into "user" (id, name, email, email_verified, username, role, banned, status)
      values (${userId}, ${rawUsername}, ${email}, true, ${rawUsername}, 'admin', false, 'pending')
    `;
    await tx`insert into user_role (user_id, role) values (${userId}, 'admin')`;
    await tx`
      insert into account (id, account_id, provider_id, user_id, password)
      values (${accountId}, ${userId}, 'credential', ${userId}, ${passwordHash})
    `;
    await tx`
      insert into invitation (user_id, token_hash, purpose, created_by, expires_at)
      values (${userId}, ${tokenHash}, 'activate', null, ${expiresAt})
    `;
    await tx`
      insert into audit_log (user_id, actor_id, action, entity_type, entity_id, metadata)
      values (${userId}, null, 'system.admin_bootstrapped', 'user', ${userId}, ${tx.json({ targetUsername: rawUsername, role: "admin" })})
    `;
  });

  console.log("Administrator created. Open this one-time link to set the login and master passwords:");
  console.log(`${appUrl}/invite/${rawToken}`);
  console.log(`The link expires at ${expiresAt.toISOString()} and can be used once.`);
} finally {
  await sql.end({ timeout: 5 });
}
