import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

/** Shared secret that Caddy injects. Direct clients cannot forge forwarded headers. */
export const PROXY_TOKEN_HEADER = "x-aegis-proxy-token";
const FALLBACK_IP = "127.0.0.1";
const MAX_FORWARDED_HOPS = 16;

type TrustedNet = { bytes: Buffer; prefix: number };

function normalizeIp(raw: string): string | null {
  const value = raw.trim().replace(/^\[|\]$/g, "");
  if (!value) return null;
  const version = isIP(value);
  if (version === 4) return value;
  if (version === 6) {
    const lower = value.toLowerCase();
    if (lower.startsWith("::ffff:") && isIP(lower.slice(7)) === 4) return lower.slice(7);
    return lower;
  }
  return null;
}

function ipToBytes(ip: string): Buffer | null {
  const version = isIP(ip);
  if (version === 4) {
    const bytes = Buffer.alloc(4);
    const parts = ip.split(".");
    for (let i = 0; i < 4; i += 1) bytes[i] = Number(parts[i]);
    return bytes;
  }
  if (version !== 6) return null;
  let value = ip.toLowerCase();
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (left.some((part) => !part) || right.some((part) => !part)) return null;
  const groups: string[] = [];
  const all = [...left, ...right];
  if (all.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  groups.push(...left);
  if (halves.length === 2) groups.push(...Array(Math.max(0, 8 - all.length)).fill("0"));
  groups.push(...right);
  if (groups.length !== 8) return null;
  const bytes = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) bytes.writeUInt16BE(parseInt(groups[i]!, 16), i * 2);
  return bytes;
}

function parseTrustedProxies(raw: string | undefined): TrustedNet[] {
  if (!raw) return [];
  const nets: TrustedNet[] = [];
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const slash = trimmed.indexOf("/");
    const ipPart = slash === -1 ? trimmed : trimmed.slice(0, slash);
    const ip = normalizeIp(ipPart);
    const bytes = ip ? ipToBytes(ip) : null;
    if (!ip || !bytes) continue;
    const maxBits = bytes.length * 8;
    let prefix = maxBits;
    if (slash !== -1) {
      const prefixText = trimmed.slice(slash + 1);
      if (!/^\d{1,3}$/.test(prefixText)) continue;
      prefix = Number(prefixText);
      if (prefix > maxBits) continue;
    }
    nets.push({ bytes, prefix });
  }
  return nets;
}

function matchesNet(ipBytes: Buffer, net: TrustedNet): boolean {
  if (ipBytes.length !== net.bytes.length) return false;
  let remaining = net.prefix;
  for (let i = 0; i < ipBytes.length && remaining > 0; i += 1) {
    const take = Math.min(8, remaining);
    const mask = take === 8 ? 0xff : (0xff << (8 - take)) & 0xff;
    if ((ipBytes[i]! & mask) !== (net.bytes[i]! & mask)) return false;
    remaining -= take;
  }
  return true;
}

function isTrustedProxy(ip: string, nets: TrustedNet[]): boolean {
  const bytes = ipToBytes(ip);
  if (!bytes) return false;
  return nets.some((net) => matchesNet(bytes, net));
}

/** True only when the request carries the shared proxy token configured for Caddy. */
export function hasTrustedProxyToken(headers: Headers): boolean {
  const expected = process.env.PROXY_SHARED_SECRET;
  if (!expected || expected.length < 16) return false;
  const provided = headers.get(PROXY_TOKEN_HEADER);
  if (!provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Resolves the client IP. X-Forwarded-For is trusted only when the request carries
 * the Caddy proxy token, and only addresses outside TRUSTED_PROXY_IPS are returned
 * (the chain is peeled from the right, so spoofed leftmost entries are ignored).
 */
export function getClientIp(headers: Headers, trustedProxiesRaw = process.env.TRUSTED_PROXY_IPS): string {
  if (!hasTrustedProxyToken(headers)) return FALLBACK_IP;
  const trustedNets = parseTrustedProxies(trustedProxiesRaw);
  if (trustedNets.length === 0) return FALLBACK_IP;
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return FALLBACK_IP;
  const rawTokens = forwarded.split(",").map((token) => token.trim()).filter(Boolean);
  if (rawTokens.length === 0 || rawTokens.length > MAX_FORWARDED_HOPS) return FALLBACK_IP;
  const tokens: string[] = [];
  for (const token of rawTokens) {
    const ip = normalizeIp(token);
    if (!ip) return FALLBACK_IP;
    tokens.push(ip);
  }
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const ip = tokens[i]!;
    if (isTrustedProxy(ip, trustedNets)) continue;
    return ip.slice(0, 64);
  }
  return FALLBACK_IP;
}

export function getUserAgent(headers: Headers): string | undefined {
  const value = headers.get("user-agent")?.trim();
  return value ? value.slice(0, 300) : undefined;
}

export type RequestMeta = {
  ip: string;
  userAgent?: string;
};

export function getRequestMeta(headers: Headers): RequestMeta {
  return { ip: getClientIp(headers), userAgent: getUserAgent(headers) };
}
