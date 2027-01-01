import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { favorite, note, vaultItem } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import type { FavoriteDTO, FavoriteTarget } from "@/lib/types";

async function assertTargetOwned(userId: string, targetType: FavoriteTarget, targetId: string): Promise<void> {
  const db = getDb();
  if (targetType === "item") {
    const rows = await db
      .select({ id: vaultItem.id })
      .from(vaultItem)
      .where(and(eq(vaultItem.id, targetId), eq(vaultItem.userId, userId)))
      .limit(1);
    if (rows.length === 0) throw Errors.notFound("Запись не найдена");
  } else {
    const rows = await db
      .select({ id: note.id })
      .from(note)
      .where(and(eq(note.id, targetId), eq(note.userId, userId)))
      .limit(1);
    if (rows.length === 0) throw Errors.notFound("Заметка не найдена");
  }
}

export async function addFavorite(
  userId: string,
  targetType: FavoriteTarget,
  targetId: string,
): Promise<FavoriteDTO> {
  await assertTargetOwned(userId, targetType, targetId);
  const db = getDb();
  await db
    .insert(favorite)
    .values({ userId, targetType, targetId })
    .onConflictDoNothing({ target: [favorite.userId, favorite.targetType, favorite.targetId] });
  const rows = await db
    .select()
    .from(favorite)
    .where(and(eq(favorite.userId, userId), eq(favorite.targetType, targetType), eq(favorite.targetId, targetId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw Errors.conflict("Не удалось добавить в избранное");
  return { targetType: row.targetType, targetId: row.targetId, createdAt: row.createdAt.toISOString() };
}

export async function removeFavorite(userId: string, targetType: FavoriteTarget, targetId: string): Promise<void> {
  await getDb()
    .delete(favorite)
    .where(and(eq(favorite.userId, userId), eq(favorite.targetType, targetType), eq(favorite.targetId, targetId)));
}
