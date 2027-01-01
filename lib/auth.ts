import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { admin, twoFactor, username } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getAppUrl, getEnv } from "@/lib/env";
import { hashLoginPassword, verifyLoginPassword } from "@/lib/auth-password";
import { betterAuthRateLimitStorage } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { recordAudit } from "@/lib/services/audit";

const env = getEnv();
const appUrl = getAppUrl();
const rpId = new URL(appUrl).hostname;
// Secure cookies need HTTPS. A local release runs on http://localhost only.
// Production deployments use https:// and keep secure cookies enabled.
const useSecureCookies = new URL(appUrl).protocol === "https:";

export const auth = betterAuth({
  appName: "Aegis Vault",
  baseURL: appUrl,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [appUrl],
  // Password sign-in goes through /api/auth/login (Redis lockout + audit).
  // Admin management goes through /api/admin/* (step-up password check).
  // Direct Better Auth routes for these operations are disabled.
  disabledPaths: [
    "/sign-in/username",
    "/sign-in/email",
    "/sign-up/email",
    "/is-username-available",
    "/request-password-reset",
    "/reset-password",
    "/send-verification-email",
    "/verify-email",
    "/change-email",
    "/delete-user",
    "/admin/create-user",
    "/admin/list-users",
    "/admin/list-user-sessions",
    "/admin/set-role",
    "/admin/ban-user",
    "/admin/unban-user",
    "/admin/revoke-user-session",
    "/admin/revoke-user-sessions",
    "/admin/remove-user",
    "/admin/set-user-password",
    "/admin/update-user",
    "/admin/impersonate-user",
    "/admin/stop-impersonating",
    "/admin/has-permission",
    "/admin/get-user",
    "/verify-password",
  ],
  database: drizzleAdapter(getDb(), {
    provider: "pg",
    schema,
    transaction: true,
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    password: {
      hash: (password) => hashLoginPassword(password),
      verify: ({ hash: storedHash, password }) => verifyLoginPassword(storedHash, password),
    },
  },
  user: {
    additionalFields: {
      status: {
        type: "string",
        required: false,
        defaultValue: "pending",
        input: false,
      },
      lastLoginAt: {
        type: "date",
        required: false,
        input: false,
      },
    },
  },
  session: {
    expiresIn: env.SESSION_MAX_AGE_HOURS * 60 * 60,
    updateAge: env.SESSION_UPDATE_AGE_MINUTES * 60,
    freshAge: 10 * 60,
  },
  advanced: {
    useSecureCookies,
    cookiePrefix: "aegis",
    ipAddress: {
      ipAddressHeaders: ["x-forwarded-for"],
      trustedProxies: (env.TRUSTED_PROXY_IPS ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 120,
    customStorage: betterAuthRateLimitStorage,
    customRules: {
      "/sign-in/passkey": { window: 60, max: 10 },
      "/two-factor/*": { window: 60, max: 8 },
      "/passkey/*": { window: 60, max: 20 },
      "/change-password": { window: 300, max: 5 },
    },
  },
  databaseHooks: {
    session: {
      create: {
        after: async (createdSession, context) => {
          try {
            await getDb()
              .update(schema.user)
              .set({ lastLoginAt: new Date() })
              .where(eq(schema.user.id, createdSession.userId));
            const headers = context?.headers ?? new Headers();
            const meta = getRequestMeta(headers);
            await recordAudit({
              userId: createdSession.userId,
              actorId: createdSession.userId,
              action: "auth.login",
              ip: meta.ip,
              userAgent: meta.userAgent,
              metadata: { path: context?.path ?? "session" },
            });
          } catch {
            console.error("auth.session_hook_failed");
          }
        },
      },
    },
  },
  hooks: {
    after: createAuthMiddleware(async (ctx) => {
      const sessionUserId = ctx.context.session?.user?.id;
      const newSessionUserId = ctx.context.newSession?.user?.id;
      const path = ctx.path;
      if (!sessionUserId && !newSessionUserId) return;

      const meta = getRequestMeta(ctx.headers ?? new Headers());
      const log = (action: string, userId: string) =>
        recordAudit({
          userId,
          actorId: userId,
          action,
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { path },
        });

      try {
        if (path === "/two-factor/verify-totp") {
          if (newSessionUserId && !sessionUserId) {
            await log("auth.2fa.verified", newSessionUserId);
          } else if (sessionUserId) {
            await log("auth.2fa.enabled", sessionUserId);
          }
        } else if (path === "/two-factor/disable" && sessionUserId) {
          await log("auth.2fa.disabled", sessionUserId);
        } else if (path === "/change-password" && sessionUserId) {
          await log("auth.password_changed", sessionUserId);
        } else if (path === "/passkey/add-passkey" && sessionUserId) {
          await log("auth.passkey_added", sessionUserId);
        } else if (path === "/passkey/delete-passkey" && sessionUserId) {
          await log("auth.passkey_removed", sessionUserId);
        }
      } catch {
        console.error("auth.audit_hook_failed");
      }
    }),
  },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 32,
      displayUsername: false,
      immutableUsername: true,
    }),
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
    twoFactor({
      issuer: "Aegis Vault",
    }),
    passkey({
      rpID: rpId,
      rpName: "Aegis Vault",
      origin: appUrl,
      // Require biometric/PIN verification on the authenticator for registration and login (F-02).
      authenticatorSelection: {
        userVerification: "required",
      },
    }),
    nextCookies(),
  ],
});

export type Auth = typeof auth;
