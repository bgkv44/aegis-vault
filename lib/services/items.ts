import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { favorite, itemRevision, vaultItem, vaultItemTag } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { assertCategoryOwned } from "@/lib/services/categories";
import { upsertAndValidateTags } from "@/lib/services/tags";
import type { DbTransaction } from "@/lib/services/tx";
import type { ItemDTO, ItemRevisionDTO } from "@/lib/types";
import type { createItemSchema, updateItemSchema } from "@/lib/validation";
import type { z } from "zod";

const MAX_REVISIONS = 20;

function toItemDto(row: typeof vaultItem.$inferSelect, tagIds: string[]): ItemDTO {
  return {
    id: row.id,
    categoryId: row.categoryId,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    tagIds,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getItemTagIds(tx: DbTransaction, itemId: string): Promise<string[]> {
  const rows = await tx
    .select({ tagId: vaultItemTag.tagId })
    .from(vaultItemTag)
    .where(eq(vaultItemTag.itemId, itemId));
  return rows.map((row) => row.tagId);
}

export async function createItem(userId: string, input: z.infer<typeof createItemSchema>): Promise<ItemDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    await assertCategoryOwned(tx, userId, input.categoryId);
    const tagIds = await upsertAndValidateTags(tx, userId, input.tags);
    const inserted = await tx
      .insert(vaultItem)
      .values({
        id: input.id,
        userId,
        categoryId: input.categoryId ?? null,
        ciphertext: input.payload.ciphertext,
        nonce: input.payload.nonce,
        cryptoVersion: input.payload.cryptoVersion,
      })
      .returning();
    if (tagIds.length > 0) {
      await tx.insert(vaultItemTag).values(tagIds.map((tagId) => ({ itemId: input.id, tagId })));
    }
    return toItemDto(inserted[0]!, tagIds);
  });
}

export async function updateItem(
  userId: string,
  itemId: string,
  input: z.infer<typeof updateItemSchema>,
): Promise<ItemDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(vaultItem)
      .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Запись не найдена");
    if (existing.deletedAt) throw Errors.conflict("Запись находится в корзине");

    const updates: Partial<typeof vaultItem.$inferInsert> = { updatedAt: new Date() };
    if (input.payload !== undefined) {
      await tx.insert(itemRevision).values({
        itemId,
        userId,
        ciphertext: existing.ciphertext,
        nonce: existing.nonce,
        cryptoVersion: existing.cryptoVersion,
      });
      const oldRevisions = await tx
        .select({ id: itemRevision.id })
        .from(itemRevision)
        .where(eq(itemRevision.itemId, itemId))
        .orderBy(desc(itemRevision.createdAt))
        .offset(MAX_REVISIONS);
      if (oldRevisions.length > 0) {
        await tx.delete(itemRevision).where(
          inArray(
            itemRevision.id,
            oldRevisions.map((row) => row.id),
          ),
        );
      }
      updates.ciphertext = input.payload.ciphertext;
      updates.nonce = input.payload.nonce;
      updates.cryptoVersion = input.payload.cryptoVersion;
    }
    if (input.categoryId !== undefined) {
      await assertCategoryOwned(tx, userId, input.categoryId);
      updates.categoryId = input.categoryId;
    }

    let tagIds: string[] | null = null;
    if (input.tags !== undefined) {
      tagIds = await upsertAndValidateTags(tx, userId, input.tags);
      await tx.delete(vaultItemTag).where(eq(vaultItemTag.itemId, itemId));
      if (tagIds.length > 0) {
        await tx.insert(vaultItemTag).values(tagIds.map((tagId) => ({ itemId, tagId })));
      }
    }

    const updated = await tx
      .update(vaultItem)
      .set(updates)
      .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
      .returning();
    const finalTagIds = tagIds ?? (await getItemTagIds(tx, itemId));
    return toItemDto(updated[0]!, finalTagIds);
  });
}

export async function trashItem(userId: string, itemId: string): Promise<ItemDTO> {
  const db = getDb();
  const rows = await db
    .select()
    .from(vaultItem)
    .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
    .limit(1);
  const existing = rows[0];
  if (!existing) throw Errors.notFound("Запись не найдена");
  const tagRows = await db.select({ tagId: vaultItemTag.tagId }).from(vaultItemTag).where(eq(vaultItemTag.itemId, itemId));
  const tagIds = tagRows.map((t) => t.tagId);
  if (existing.deletedAt) return toItemDto(existing, tagIds);
  const updated = await db
    .update(vaultItem)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId), isNull(vaultItem.deletedAt)))
    .returning();
  return toItemDto(updated[0] ?? { ...existing, deletedAt: new Date() }, tagIds);
}

export async function restoreItem(userId: string, itemId: string): Promise<ItemDTO> {
  const db = getDb();
  const rows = await db
    .select()
    .from(vaultItem)
    .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
    .limit(1);
  const existing = rows[0];
  if (!existing) throw Errors.notFound("Запись не найдена");
  if (!existing.deletedAt) throw Errors.conflict("Запись не находится в корзине");
  const updated = await db
    .update(vaultItem)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
    .returning();
  const tagRows = await db.select({ tagId: vaultItemTag.tagId }).from(vaultItemTag).where(eq(vaultItemTag.itemId, itemId));
  return toItemDto(updated[0]!, tagRows.map((t) => t.tagId));
}

export async function purgeItem(userId: string, itemId: string): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: vaultItem.id, deletedAt: vaultItem.deletedAt })
      .from(vaultItem)
      .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Запись не найдена");
    if (!existing.deletedAt) throw Errors.conflict("Сначала переместите запись в корзину");
    await tx.delete(favorite).where(and(eq(favorite.userId, userId), eq(favorite.targetType, "item"), eq(favorite.targetId, itemId)));
    await tx.delete(vaultItem).where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)));
  });
}

export async function getItemRevisions(userId: string, itemId: string): Promise<ItemRevisionDTO[]> {
  const db = getDb();
  const itemRows = await db
    .select({ id: vaultItem.id })
    .from(vaultItem)
    .where(and(eq(vaultItem.id, itemId), eq(vaultItem.userId, userId)))
    .limit(1);
  if (itemRows.length === 0) throw Errors.notFound("Запись не найдена");
  const rows = await db
    .select()
    .from(itemRevision)
    .where(and(eq(itemRevision.itemId, itemId), eq(itemRevision.userId, userId)))
    .orderBy(desc(itemRevision.createdAt))
    .limit(MAX_REVISIONS);
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function listTrashedItemIds(tx: DbTransaction, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: vaultItem.id })
    .from(vaultItem)
    .where(and(eq(vaultItem.userId, userId), isNotNull(vaultItem.deletedAt)));
  return rows.map((row) => row.id);
}
