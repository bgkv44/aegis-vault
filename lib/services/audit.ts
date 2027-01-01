import { getDb } from "@/lib/db";
import { auditLog, securityEvent } from "@/lib/db/schema";
import { getRequestMeta } from "@/lib/request";

const SENSITIVE_KEY = /(pass(word|phrase)?|secret|token|key|cipher|content|body|note|code|recovery|master|clipboard|credential|session)/i;

const ALLOWED_METADATA_KEYS = new Set([
  "reason",
  "username",
  "targetUsername",
  "role",
  "purpose",
  "path",
  "method",
  "count",
  "limit",
  "retryAfter",
  "severity",
  "outcome",
  "source",
  "requestId",
  "status",
]);

/**
 * Audit metadata is intentionally allow-listed and scalar-only. Secret values,
 * ciphertext, decrypted content and free-form payloads can never be written.
 */
export function sanitizeMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!metadata) return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!ALLOWED_METADATA_KEYS.has(key) || SENSITIVE_KEY.test(key)) continue;
    if (typeof value === "string") {
      result[key] = value.slice(0, 120);
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      result[key] = value;
    }
  }
  return result;
}

export type AuditInput = {
  userId?: string | null;
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
};

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await getDb().insert(auditLog).values({
      userId: input.userId ?? null,
      actorId: input.actorId ?? input.userId ?? null,
      action: input.action.slice(0, 80),
      entityType: input.entityType?.slice(0, 60) ?? null,
      entityId: input.entityId?.slice(0, 100) ?? null,
      ip: input.ip?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      metadata: sanitizeMetadata(input.metadata),
    });
  } catch (error) {
    // Never include input values in logs: they can contain sensitive context.
    console.error("audit.write_failed", error instanceof Error ? error.name : "unknown");
  }
}

export type SecurityEventInput = {
  userId?: string | null;
  type: string;
  severity?: "info" | "warning" | "critical";
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
};

export async function recordSecurityEvent(input: SecurityEventInput): Promise<void> {
  try {
    await getDb().insert(securityEvent).values({
      userId: input.userId ?? null,
      type: input.type.slice(0, 80),
      severity: input.severity ?? "info",
      ip: input.ip?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      metadata: sanitizeMetadata(input.metadata),
    });
  } catch (error) {
    console.error("security_event.write_failed", error instanceof Error ? error.name : "unknown");
  }
}

/** Convenience helper for route handlers. */
export async function auditFromRequest(
  headers: Headers,
  input: Omit<AuditInput, "ip" | "userAgent">,
): Promise<void> {
  const meta = getRequestMeta(headers);
  await recordAudit({ ...input, ip: meta.ip, userAgent: meta.userAgent });
}

export async function securityEventFromRequest(
  headers: Headers,
  input: Omit<SecurityEventInput, "ip" | "userAgent">,
): Promise<void> {
  const meta = getRequestMeta(headers);
  await recordSecurityEvent({ ...input, ip: meta.ip, userAgent: meta.userAgent });
}
