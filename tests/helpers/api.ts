export const TEST_ORIGIN = "http://127.0.0.1:3000";

export type ApiRequestOptions = {
  method?: string;
  headers?: HeadersInit;
  body?: unknown;
  rawBody?: string;
};

export function apiRequest(path: string, options: ApiRequestOptions = {}): Request {
  const method = (options.method ?? (options.body !== undefined || options.rawBody !== undefined ? "POST" : "GET")).toUpperCase();
  const headers = new Headers(options.headers);
  if (!headers.has("origin") && method !== "GET" && method !== "HEAD") headers.set("origin", TEST_ORIGIN);
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  }
  return new Request(`${TEST_ORIGIN}${path}`, { method, headers, body });
}

export type JsonResponse<T = Record<string, unknown>> = { status: number; headers: Headers; body: T };

export async function readResponse<T = Record<string, unknown>>(response: Response): Promise<JsonResponse<T>> {
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, headers: response.headers, body: body as T };
}

export function errorCode(body: unknown): string | undefined {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error?: { code?: string } }).error;
    return error?.code;
  }
  return undefined;
}
