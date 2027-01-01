import { NextResponse, type NextRequest } from "next/server";
import { hasTrustedProxyToken, PROXY_TOKEN_HEADER } from "@/lib/request";

const isDev = process.env.NODE_ENV === "development";

/**
 * Adds a per-request nonce and a strict Content-Security-Policy.
 * Next.js reads the nonce from the request CSP header and attaches it to
 * its own script tags, so no 'unsafe-inline' is needed for scripts in prod.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const trustedProxy = hasTrustedProxyToken(request.headers);
  const forwardedProto = trustedProxy ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() : undefined;
  const isHttps = request.nextUrl.protocol === "https:" || forwardedProto === "https";
  // libsodium-wrappers-sumo compiles WebAssembly (crypto_pwhash / AEAD). CSP
  // needs 'wasm-unsafe-eval' for WebAssembly.instantiate; this does not allow
  // JavaScript eval (that stays dev-only via 'unsafe-eval').
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "media-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(isDev || !isHttps ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  if (!trustedProxy) {
    // Direct requests (not from Caddy) must not be able to spoof forwarded metadata.
    requestHeaders.delete("x-forwarded-for");
    requestHeaders.delete("x-real-ip");
    requestHeaders.delete("x-forwarded-proto");
    requestHeaders.delete(PROXY_TOKEN_HEADER);
  }
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|woff2?)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
