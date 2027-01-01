import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tag } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import type { DbTransaction } from "@/lib/services/tx";
import type { TagDTO, TagInputDTO } from "@/lib/types";

/**
 * Validates that existing tag ids belong to the user and inserts new tags.
 * Tag ciphertext is ignored for existing ids so a client cannot overwrite it
 * with data from another user or a stale copy.
 */
export async function upsertAndValidateTags(
  tx: DbTransaction,
  userId: string,
  tags: TagInputDTO[],
): Promise<string[]> {
  const unique = new Map<string, TagInputDTO>();
  for (const item of tags) unique.set(item.id, item);
  const list = [...unique.values()];
  if (list.length === 0) return [];

  const ids = list.map((item) => item.id);
  const existing = await tx
    .select({ id: tag.id, userId: tag.userId })
    .from(tag)
    .where(inArray(tag.id, ids));

  const existingIds = new Set<string>();
  for (const row of existing) {
    if (row.userId !== userId) throw Errors.notFound("Тег не найден");
    existingIds.add(row.id);
  }

  const toInsert = list.filter((item) => !existingIds.has(item.id));
  if (toInsert.length > 0) {
    await tx.insert(tag).values(
      toInsert.map((item) => ({
        id: item.id,
        userId,
        ciphertext: item.ciphertext,
        nonce: item.nonce,
        cryptoVersion: item.cryptoVersion,
      })),
    );
  }
  return list.map((item) => item.id);
}

export async function deleteTagForUser(userId: string, tagId: string): Promise<void> {
  const deleted = await getDb()
    .delete(tag)
    .where(and(eq(tag.id, tagId), eq(tag.userId, userId)))
    .returning({ id: tag.id });
  if (deleted.length === 0) throw Errors.notFound("Тег не найден");
}

export function toTagDto(row: typeof tag.$inferSelect): TagDTO {
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    createdAt: row.createdAt.toISOString(),
  };
}
