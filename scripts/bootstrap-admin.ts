import { config as loadEnv } from "dotenv";

loadEnv({ path: process.env.NODE_ENV === "test" ? ".env.test" : ".env.local" });

const { bootstrapAdmin } = await import("@/lib/services/users");
const { closeDb } = await import("@/lib/db");
const { closeRedis } = await import("@/lib/redis");

async function main() {
  const username = process.argv[2] ?? process.env.ADMIN_USERNAME ?? "admin";
  const result = await bootstrapAdmin(username);
  if (result.alreadyBootstrapped) {
    console.log(`Administrator already exists: ${result.username}. Use the admin panel to issue a new link.`);
  } else {
    console.log("Administrator created. Open this one-time link to set the login and master passwords:");
    console.log(result.inviteUrl);
    console.log(`The link expires at ${result.expiresAt.toISOString()} and can be used once.`);
  }
  await closeDb();
  await closeRedis();
}

main().catch(async (error: unknown) => {
  console.error("Bootstrap failed:", error instanceof Error ? error.message : error);
  await closeDb().catch(() => {});
  await closeRedis().catch(() => {});
  process.exit(1);
});
