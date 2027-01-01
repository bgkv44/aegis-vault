import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { apiError, apiJson, assertSameOrigin, enforceIpRateLimit, readJson } from "@/lib/api";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { AppError, Errors } from "@/lib/errors";
import { clearLoginFailures, getLoginLockRemaining, registerLoginFailure } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { recordAudit, recordSecurityEvent } from "@/lib/services/audit";
import { getPolicy } from "@/lib/services/policy";
import { loginSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const INVALID_MESSAGE = "Неверное имя пользователя или пароль";

function invalidCredentials(): AppError {
  return new AppError(401, "INVALID_CREDENTIALS", INVALID_MESSAGE);
}

function forwardAuthHeaders(response: NextResponse, authHeaders: Headers): void {
  const cookies =
    typeof authHeaders.getSetCookie === "function"
      ? authHeaders.getSetCookie()
      : [authHeaders.get("set-cookie")].filter((value): value is string => Boolean(value));
  for (const cookie of cookies) response.headers.append("set-cookie", cookie);
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    assertSameOrigin(request);
    await enforceIpRateLimit(request, "login", 30, 15 * 60);
    const body = await readJson(request, loginSchema);
    const username = body.username.trim().toLowerCase();
    const meta = getRequestMeta(request.headers);
    const policy = await getPolicy();

    const lockRemaining = await getLoginLockRemaining(username);
    if (lockRemaining < 0) throw Errors.serviceUnavailable("Сервис входа временно недоступен");
    if (lockRemaining > 0) {
      await recordSecurityEvent({
        type: "auth.login_locked",
        severity: "warning",
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason: "locked", username },
      });
      throw Errors.rateLimited(lockRemaining);
    }

    const existingRows = await getDb()
      .select({
        id: user.id,
        username: user.username,
        status: user.status,
        banned: user.banned,
        role: user.role,
        twoFactorEnabled: user.twoFactorEnabled,
      })
      .from(user)
      .where(eq(user.username, username))
      .limit(1);
    const existing = existingRows[0];

    const fail = async (reason: string, userId: string | null): Promise<never> => {
      const failure = await registerLoginFailure(
        username,
        policy.loginMaxAttempts,
        policy.loginWindowMinutes * 60,
        policy.loginLockMinutes * 60,
      );
      if (failure.unavailable) throw Errors.serviceUnavailable("Сервис входа временно недоступен");
      await recordAudit({
        userId,
        actorId: null,
        action: "auth.login_failed",
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason, username },
      });
      await recordSecurityEvent({
        userId,
        type: "auth.login_failed",
        severity: "warning",
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { reason, username, count: failure.attempts, limit: policy.loginMaxAttempts },
      });
      if (failure.locked) {
        await recordSecurityEvent({
          userId,
          type: "auth.account_locked",
          severity: "critical",
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { reason: "too_many_attempts", username, retryAfter: failure.retryAfter },
        });
        throw Errors.rateLimited(failure.retryAfter);
      }
      throw invalidCredentials();
    };

    if (existing && (existing.banned || existing.status !== "active")) {
      await fail(existing.banned ? "blocked" : "pending", existing.id);
    }

    type SignInResult = {
      headers: Headers;
      response: {
        twoFactorRedirect?: boolean;
        user?: { id: string; role?: string | null };
      };
    };

    let result: SignInResult;
    try {
      result = (await auth.api.signInUsername({
        body: { username, password: body.password },
        headers: request.headers,
        returnHeaders: true,
      })) as unknown as SignInResult;
    } catch {
      await fail("invalid_credentials", existing?.id ?? null);
      throw invalidCredentials();
    }

    if (result.response.twoFactorRedirect) {
      await clearLoginFailures(username);
      const response = apiJson({ twoFactorRequired: true });
      forwardAuthHeaders(response, result.headers);
      return response;
    }

    if (!existing || result.response.user?.id !== existing.id) {
      await clearLoginFailures(username);
      throw invalidCredentials();
    }

    await clearLoginFailures(username);
    const response = apiJson({
      twoFactorRequired: false,
      user: {
        id: existing.id,
        username: existing.username ?? username,
        role: existing.role === "admin" ? "admin" : "user",
        twoFactorEnabled: Boolean(existing.twoFactorEnabled),
      },
    });
    forwardAuthHeaders(response, result.headers);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
