"use client";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

type FetchOptions = Omit<RequestInit, "body"> & { body?: unknown };

async function apiRequest(url: string, options: FetchOptions): Promise<Response> {
  const method = (options.method ?? (options.body !== undefined ? "POST" : "GET")).toUpperCase();
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }
  try {
    return await fetch(url, {
      ...options,
      method,
      headers,
      body,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(0, "NETWORK_ERROR", "Нет соединения с сервером");
  }
}

async function responseError(response: Response): Promise<ApiClientError> {
  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  const errorObj =
    payload && typeof payload === "object" && "error" in payload
      ? (payload as { error?: { code?: string; message?: string; retryAfter?: number } }).error
      : undefined;
  const code = errorObj?.code ?? `HTTP_${response.status}`;
  const message = errorObj?.message ?? "Не удалось выполнить запрос";
  if (response.status === 401 && typeof window !== "undefined") {
    const path = window.location.pathname;
    if (!path.startsWith("/login") && !path.startsWith("/invite")) {
      window.location.assign("/login?expired=1");
    }
  }
  return new ApiClientError(response.status, code, message, errorObj?.retryAfter);
}

export async function apiFetch<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const response = await apiRequest(url, options);
  if (!response.ok) throw await responseError(response);
  const text = await response.text();
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null as T;
  }
}

export async function apiFetchBlob(url: string, options: FetchOptions = {}): Promise<Blob> {
  const response = await apiRequest(url, options);
  if (!response.ok) throw await responseError(response);
  return response.blob();
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return "Произошла ошибка";
}
