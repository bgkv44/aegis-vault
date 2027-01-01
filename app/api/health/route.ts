import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { pingRedis } from "@/lib/redis";
import { NO_STORE_HEADERS } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  let database = false;
  try {
    await getDb().execute(sql`select 1`);
    database = true;
  } catch {
    database = false;
  }
  const redis = await pingRedis();
  const ok = database && redis.ok;
  return NextResponse.json(
    {
      status: ok ? "ok" : "degraded",
      checks: { database, redis: redis.ok },
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: NO_STORE_HEADERS },
  );
}
