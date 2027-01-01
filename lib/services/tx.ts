import type { Database } from "@/lib/db";

export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
