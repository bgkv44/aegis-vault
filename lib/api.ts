import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { ZodError } from "zod";
import { AppError, Errors } from "@/lib/errors";
import { auth } from "@/lib/auth";
import { getAppUrl } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import type { SessionUser, UserRoleName, UserStatus } from "@/lib/types";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
} as const;

export function apiJson<T>(data: T, status = 200, extraHeaders?: HeadersInit): NextResponse {
  return NextResponse.json(data, { status, headers: { ...NO_STORE_HEADERS, ...extraHeaders } });
}

export function apiError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const headers: Record<string, string> = { ...NO_STORE_HEADERS };
    if (error.retryAfter) headers["Retry-After"] = String(error.retryAfter);
    return NextResponse.json(
      { error: { code: error.code, message: error.message, retryAfter: error.retryAfter } },
      { status: error.status, headers },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Проверьте введённые данные" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  console.error("api.unhandled", error instanceof Error ? error.name : "unknown");
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Внутренняя ошибка сервера" } },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}

export function assertSameOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const contentType = request.headers.get("content-type") ?? "";
  // Better Auth's multipart/form-data callbacks enforce origin themselves.
  const origin = request.headers.get("origin");
  if (!origin) throw Errors.csrf();
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    throw Errors.csrf();
  }
  const requestOrigin = new URL(request.url).origin;
  const appOrigin = new URL(getAppUrl()).origin;
  if (originUrl.origin !== requestOrigin && originUrl.origin !== appOrigin) {
    throw Errors.csrf();
  }
  // Reject obvious cross-site form posts even when Origin header is absent in
  // older browsers (double-submit signal).
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw Errors.csrf();
  }
  void contentType;
}

export async function readJson<T>(request: Request, schema: ZodType<T>, maxBytes = 1_200_000): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Ожидается JSON");
  }
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader && Number(lengthHeader) > maxBytes) throw Errors.payloadTooLarge();
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    throw Errors.badRequest();
  }
  if (raw.length > maxBytes) throw Errors.payloadTooLarge();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw Errors.badRequest();
  }
  return schema.parse(json);
}

export type AuthContext = {
  user: SessionUser;
  sessionId: string;
  banned: boolean;
};

export async function getAuthContext(headers: Headers): Promise<AuthContext | null> {
  const result = await auth.api.getSession({ headers });
  if (!result?.session || !result.user) return null;
  const rawUser = result.user as typeof result.user & {
    username?: string | null;
    role?: string | null;
    status?: string | null;
    twoFactorEnabled?: boolean | null;
    lastLoginAt?: Date | string | null;
  };
  const lastLogin = rawUser.lastLoginAt;
  const user: SessionUser = {
    id: rawUser.id,
    username: rawUser.username ?? rawUser.name,
    name: rawUser.name,
    role: (rawUser.role === "admin" ? "admin" : "user") as UserRoleName,
    status: (rawUser.status === "active" ? "active" : "pending") as UserStatus,
    twoFactorEnabled: Boolean(rawUser.twoFactorEnabled),
    lastLoginAt: lastLogin ? new Date(lastLogin).toISOString() : null,
  };
  const banned = Boolean((rawUser as { banned?: boolean | null }).banned);
  return { user, sessionId: result.session.id, banned };
}

export async function requireSession(request: Request): Promise<AuthContext> {
  const context = await getAuthContext(request.headers);
  if (!context) throw Errors.unauthorized();
  if (context.user.status !== "active") throw Errors.unauthorized();
  // Better Auth rejects banned users, but keep a defence-in-depth check.
  if (context.banned) throw Errors.forbidden("Аккаунт заблокирован");
  return context;
}

export async function requireAdmin(request: Request): Promise<AuthContext> {
  const context = await requireSession(request);
  if (context.user.role !== "admin") throw Errors.forbidden();
  return context;
}

export async function enforceRateLimit(key: string, limit: number, windowSeconds: number, message?: string): Promise<void> {
  const result = await consumeRateLimit(key, limit, windowSeconds);
  if (result.unavailable) throw Errors.serviceUnavailable("Сервис ограничения запросов недоступен");
  if (!result.allowed) {
    throw Errors.rateLimited(result.retryAfter || windowSeconds);
  }
  void message;
}

export async function enforceUserRateLimit(
  userId: string,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  await enforceRateLimit(`user:${userId}:${bucket}`, limit, windowSeconds);
}

export async function enforceIpRateLimit(
  request: Request,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const ip = getClientIp(request.headers);
  await enforceRateLimit(`ip:${ip}:${bucket}`, limit, windowSeconds);
}

export function parseUuidParam(value: string | undefined): string {
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw Errors.notFound();
  }
  return value;
}

/** Opaque Better Auth IDs (user, session, passkey) are not UUIDs; validate the path segment strictly. */
export function parseIdParam(value: string | undefined): string {
  if (!value || value.length > 128 || !/^[A-Za-z0-9._-]+$/.test(value)) {
    throw Errors.notFound();
  }
  return value;
}
