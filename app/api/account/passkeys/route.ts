import { desc, eq } from "drizzle-orm";
import { apiError, apiJson, enforceUserRateLimit, requireSession } from "@/lib/api";
import { getDb } from "@/lib/db";
import { passkey } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const { user } = await requireSession(request);
    await enforceUserRateLimit(user.id, "account-read", 120, 60);
    const rows = await getDb()
      .select({
        id: passkey.id,
        name: passkey.name,
        deviceType: passkey.deviceType,
        backedUp: passkey.backedUp,
        createdAt: passkey.createdAt,
        aaguid: passkey.aaguid,
      })
      .from(passkey)
      .where(eq(passkey.userId, user.id))
      .orderBy(desc(passkey.createdAt));
    return apiJson({
      passkeys: rows.map((row) => ({
        id: row.id,
        name: row.name ?? "Passkey",
        deviceType: row.deviceType,
        backedUp: row.backedUp,
        createdAt: row.createdAt ? row.createdAt.toISOString() : null,
        aaguid: row.aaguid,
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

