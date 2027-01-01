import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { category } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import type { DbTransaction } from "@/lib/services/tx";
import type { CategoryDTO } from "@/lib/types";
import type { createCategorySchema, updateCategorySchema } from "@/lib/validation";
import type { z } from "zod";

export function toCategoryDto(row: typeof category.$inferSelect): CategoryDTO {
  return {
    id: row.id,
    parentId: row.parentId,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function assertCategoryOwned(
  tx: DbTransaction,
  userId: string,
  categoryId: string | null | undefined,
): Promise<void> {
  if (!categoryId) return;
  const rows = await tx
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.id, categoryId), eq(category.userId, userId)))
    .limit(1);
  if (rows.length === 0) throw Errors.notFound("Категория не найдена");
}

async function assertValidParent(
  tx: DbTransaction,
  userId: string,
  categoryId: string,
  parentId: string | null | undefined,
): Promise<void> {
  if (!parentId) return;
  if (parentId === categoryId) throw Errors.conflict("Категория не может быть родителем самой себе");
  let current: string | null = parentId;
  let hops = 0;
  while (current) {
    hops += 1;
    if (hops > 64) throw Errors.conflict("Слишком глубокая вложенность категорий");
    const rows: Array<{ id: string; userId: string; parentId: string | null }> = await tx
      .select({ id: category.id, userId: category.userId, parentId: category.parentId })
      .from(category)
      .where(eq(category.id, current))
      .limit(1);
    const node: { id: string; userId: string; parentId: string | null } | undefined = rows[0];
    if (!node || node.userId !== userId) throw Errors.notFound("Родительская категория не найдена");
    if (node.id === categoryId) throw Errors.conflict("Нельзя создать циклическую вложенность категорий");
    current = node.parentId;
  }
}

export async function createCategory(
  userId: string,
  input: z.infer<typeof createCategorySchema>,
): Promise<CategoryDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = await tx
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.id, parentId), eq(category.userId, userId)))
        .limit(1);
      if (parent.length === 0) throw Errors.notFound("Родительская категория не найдена");
    }
    const inserted = await tx
      .insert(category)
      .values({
        id: input.id,
        userId,
        parentId,
        ciphertext: input.payload.ciphertext,
        nonce: input.payload.nonce,
        cryptoVersion: input.payload.cryptoVersion,
      })
      .returning();
    return toCategoryDto(inserted[0]!);
  });
}

export async function updateCategory(
  userId: string,
  categoryId: string,
  input: z.infer<typeof updateCategorySchema>,
): Promise<CategoryDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(category)
      .where(and(eq(category.id, categoryId), eq(category.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Категория не найдена");
    let parentId = existing.parentId;
    if (input.parentId !== undefined) {
      await assertValidParent(tx, userId, categoryId, input.parentId);
      parentId = input.parentId;
    }
    const updated = await tx
      .update(category)
      .set({
        parentId,
        ciphertext: input.payload.ciphertext,
        nonce: input.payload.nonce,
        cryptoVersion: input.payload.cryptoVersion,
        updatedAt: new Date(),
      })
      .where(and(eq(category.id, categoryId), eq(category.userId, userId)))
      .returning();
    return toCategoryDto(updated[0]!);
  });
}

export async function deleteCategory(userId: string, categoryId: string): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: category.id, parentId: category.parentId })
      .from(category)
      .where(and(eq(category.id, categoryId), eq(category.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Категория не найдена");
    // Re-parent children, unlink items (FK ON DELETE SET NULL handles items).
    await tx
      .update(category)
      .set({ parentId: existing.parentId, updatedAt: new Date() })
      .where(and(eq(category.parentId, categoryId), eq(category.userId, userId)));
    await tx.delete(category).where(and(eq(category.id, categoryId), eq(category.userId, userId)));
  });
}
