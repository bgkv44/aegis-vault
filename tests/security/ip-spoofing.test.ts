import { beforeEach, describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";
import { getClientIp, PROXY_TOKEN_HEADER } from "@/lib/request";
import { testHeaders, resetDatabase } from "../helpers/db";
import { apiRequest, errorCode, readResponse } from "../helpers/api";

import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as activationResetRoute } from "@/app/api/activation/reset/route";

function proxyHeaders(xff: string, token = process.env.PROXY_SHARED_SECRET ?? ""): Headers {
  return new Headers({
    "x-forwarded-for": xff,
    [PROXY_TOKEN_HEADER]: token,
  });
}

beforeEach(async () => {
  await resetDatabase();
});

describe("security: X-Forwarded-For spoofing protection (F-05)", () => {
  it("ignores forwarded headers without the Caddy proxy token", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": "203.0.113.5" }))).toBe("127.0.0.1");
    expect(getClientIp(proxyHeaders("203.0.113.5", "wrong-proxy-secret"))).toBe("127.0.0.1");
    expect(getClientIp(new Headers({ "x-real-ip": "203.0.113.5" }))).toBe("127.0.0.1");
  });

  it("uses only configured trusted proxies and ignores spoofed leftmost addresses", () => {
    expect(getClientIp(proxyHeaders("203.0.113.5"), "127.0.0.1,::1")).toBe("203.0.113.5");
    // An attacker-supplied leftmost address must not replace the address appended by the proxy.
    expect(getClientIp(proxyHeaders("198.51.100.99, 203.0.113.5"), "127.0.0.1,::1")).toBe("203.0.113.5");
    // Trusted proxy hops are peeled from the right.
    expect(getClientIp(proxyHeaders("203.0.113.5, 127.0.0.1"), "127.0.0.1,::1")).toBe("203.0.113.5");
    expect(getClientIp(proxyHeaders("203.0.113.5, 10.1.2.3"), "10.0.0.0/8")).toBe("203.0.113.5");
    // A chain that contains only proxy addresses or invalid data yields the safe fallback.
    expect(getClientIp(proxyHeaders("127.0.0.1, ::1"), "127.0.0.1,::1")).toBe("127.0.0.1");
    expect(getClientIp(proxyHeaders("not-an-ip"), "127.0.0.1,::1")).toBe("127.0.0.1");
    // Without configured proxies forwarded headers are not trusted at all.
    expect(getClientIp(proxyHeaders("203.0.113.5"), "")).toBe("127.0.0.1");
    // IPv4-mapped IPv6 and bracketed IPv6 are normalized.
    expect(getClientIp(proxyHeaders("::ffff:203.0.113.5"), "127.0.0.1,::1")).toBe("203.0.113.5");
    expect(getClientIp(proxyHeaders("[2001:db8::1]"), "127.0.0.1,::1")).toBe("2001:db8::1");
  });

  it("cannot bypass the per-IP rate limit by rotating spoofed leftmost X-Forwarded-For values", async () => {
    const realIp = "203.0.113.150";
    for (let i = 0; i < 10; i += 1) {
      const attempt = await readResponse(
        await activationResetRoute(
          apiRequest("/api/activation/reset", {
            headers: testHeaders({ "x-forwarded-for": `198.51.100.${i + 1}, ${realIp}` }),
            body: {},
          }),
        ),
      );
      expect(attempt.status, `attempt ${i}`).toBe(400);
      expect(errorCode(attempt.body)).toBe("VALIDATION_ERROR");
    }
    const limited = await readResponse(
      await activationResetRoute(
        apiRequest("/api/activation/reset", {
          headers: testHeaders({ "x-forwarded-for": "198.51.100.200, 203.0.113.150" }),
          body: {},
        }),
      ),
    );
    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe("RATE_LIMITED");

    // A different real client address is not affected.
    const otherClient = await readResponse(
      await activationResetRoute(
        apiRequest("/api/activation/reset", {
          headers: testHeaders({ "x-forwarded-for": "203.0.113.151" }),
          body: {},
        }),
      ),
    );
    expect(otherClient.status).toBe(400);
  });

  it("records the resolved client IP in the audit log, not a spoofed leftmost value", async () => {
    const response = await readResponse(
      await loginRoute(
        apiRequest("/api/auth/login", {
          headers: testHeaders({ "x-forwarded-for": "198.51.100.55, 203.0.113.77" }),
          body: { username: "ghost-user", password: "Wrong-Password-2026!" },
        }),
      ),
    );
    expect(response.status).toBe(401);
    const rows = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "auth.login_failed"))
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    expect(rows[0]?.ip).toBe("203.0.113.77");
  });
});
