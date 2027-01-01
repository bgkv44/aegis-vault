import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { favorite, note, noteTag, notebook, vaultItem } from "@/lib/db/schema";
import { Errors } from "@/lib/errors";
import { upsertAndValidateTags } from "@/lib/services/tags";
import type { DbTransaction } from "@/lib/services/tx";
import type { NoteDTO, NotebookDTO } from "@/lib/types";
import type { createNoteSchema, createNotebookSchema, updateNoteSchema, updateNotebookSchema } from "@/lib/validation";
import type { z } from "zod";

function toNoteDto(row: typeof note.$inferSelect, tagIds: string[]): NoteDTO {
  return {
    id: row.id,
    notebookId: row.notebookId,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    tagIds,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function getNoteTagIds(tx: DbTransaction, noteId: string): Promise<string[]> {
  const rows = await tx.select({ tagId: noteTag.tagId }).from(noteTag).where(eq(noteTag.noteId, noteId));
  return rows.map((row) => row.tagId);
}

async function assertNotebookOwned(
  tx: DbTransaction,
  userId: string,
  notebookId: string | null | undefined,
): Promise<void> {
  if (!notebookId) return;
  const rows = await tx
    .select({ id: notebook.id })
    .from(notebook)
    .where(and(eq(notebook.id, notebookId), eq(notebook.userId, userId)))
    .limit(1);
  if (rows.length === 0) throw Errors.notFound("Блокнот не найден");
}

// ── Notebooks ────────────────────────────────────────────────

function toNotebookDto(row: typeof notebook.$inferSelect): NotebookDTO {
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    cryptoVersion: row.cryptoVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createNotebook(
  userId: string,
  input: z.infer<typeof createNotebookSchema>,
): Promise<NotebookDTO> {
  const inserted = await getDb()
    .insert(notebook)
    .values({
      id: input.id,
      userId,
      ciphertext: input.payload.ciphertext,
      nonce: input.payload.nonce,
      cryptoVersion: input.payload.cryptoVersion,
    })
    .returning();
  return toNotebookDto(inserted[0]!);
}

export async function updateNotebook(
  userId: string,
  notebookId: string,
  input: z.infer<typeof updateNotebookSchema>,
): Promise<NotebookDTO> {
  const updated = await getDb()
    .update(notebook)
    .set({
      ciphertext: input.payload.ciphertext,
      nonce: input.payload.nonce,
      cryptoVersion: input.payload.cryptoVersion,
      updatedAt: new Date(),
    })
    .where(and(eq(notebook.id, notebookId), eq(notebook.userId, userId)))
    .returning();
  if (!updated[0]) throw Errors.notFound("Блокнот не найден");
  return toNotebookDto(updated[0]);
}

export async function deleteNotebook(userId: string, notebookId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const rows = await tx
      .select({ id: notebook.id })
      .from(notebook)
      .where(and(eq(notebook.id, notebookId), eq(notebook.userId, userId)))
      .limit(1);
    if (!rows[0]) throw Errors.notFound("Блокнот не найден");
    await tx
      .update(note)
      .set({ notebookId: null, updatedAt: new Date() })
      .where(and(eq(note.notebookId, notebookId), eq(note.userId, userId)));
    await tx.delete(notebook).where(and(eq(notebook.id, notebookId), eq(notebook.userId, userId)));
  });
}

// ── Notes ────────────────────────────────────────────────────

export async function createNote(userId: string, input: z.infer<typeof createNoteSchema>): Promise<NoteDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    await assertNotebookOwned(tx, userId, input.notebookId);
    const tagIds = await upsertAndValidateTags(tx, userId, input.tags);
    const inserted = await tx
      .insert(note)
      .values({
        id: input.id,
        userId,
        notebookId: input.notebookId ?? null,
        ciphertext: input.payload.ciphertext,
        nonce: input.payload.nonce,
        cryptoVersion: input.payload.cryptoVersion,
      })
      .returning();
    if (tagIds.length > 0) {
      await tx.insert(noteTag).values(tagIds.map((tagId) => ({ noteId: input.id, tagId })));
    }
    return toNoteDto(inserted[0]!, tagIds);
  });
}

export async function updateNote(
  userId: string,
  noteId: string,
  input: z.infer<typeof updateNoteSchema>,
): Promise<NoteDTO> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(note)
      .where(and(eq(note.id, noteId), eq(note.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Заметка не найдена");
    if (existing.deletedAt) throw Errors.conflict("Заметка находится в корзине");

    const updates: Partial<typeof note.$inferInsert> = { updatedAt: new Date() };
    if (input.payload !== undefined) {
      updates.ciphertext = input.payload.ciphertext;
      updates.nonce = input.payload.nonce;
      updates.cryptoVersion = input.payload.cryptoVersion;
    }
    if (input.notebookId !== undefined) {
      await assertNotebookOwned(tx, userId, input.notebookId);
      updates.notebookId = input.notebookId;
    }
    let tagIds: string[] | null = null;
    if (input.tags !== undefined) {
      tagIds = await upsertAndValidateTags(tx, userId, input.tags);
      await tx.delete(noteTag).where(eq(noteTag.noteId, noteId));
      if (tagIds.length > 0) {
        await tx.insert(noteTag).values(tagIds.map((tagId) => ({ noteId, tagId })));
      }
    }

    const updated = await tx
      .update(note)
      .set(updates)
      .where(and(eq(note.id, noteId), eq(note.userId, userId)))
      .returning();
    return toNoteDto(updated[0]!, tagIds ?? (await getNoteTagIds(tx, noteId)));
  });
}

export async function trashNote(userId: string, noteId: string): Promise<NoteDTO> {
  const db = getDb();
  const rows = await db
    .select()
    .from(note)
    .where(and(eq(note.id, noteId), eq(note.userId, userId)))
    .limit(1);
  const existing = rows[0];
  if (!existing) throw Errors.notFound("Заметка не найдена");
  const tagRows = await db.select({ tagId: noteTag.tagId }).from(noteTag).where(eq(noteTag.noteId, noteId));
  const tagIds = tagRows.map((row) => row.tagId);
  if (existing.deletedAt) return toNoteDto(existing, tagIds);
  const updated = await db
    .update(note)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(note.id, noteId), eq(note.userId, userId), isNull(note.deletedAt)))
    .returning();
  return toNoteDto(updated[0] ?? { ...existing, deletedAt: new Date() }, tagIds);
}

export async function restoreNote(userId: string, noteId: string): Promise<NoteDTO> {
  const db = getDb();
  const rows = await db
    .select()
    .from(note)
    .where(and(eq(note.id, noteId), eq(note.userId, userId)))
    .limit(1);
  const existing = rows[0];
  if (!existing) throw Errors.notFound("Заметка не найдена");
  if (!existing.deletedAt) throw Errors.conflict("Заметка не находится в корзине");
  const updated = await db
    .update(note)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(note.id, noteId), eq(note.userId, userId)))
    .returning();
  const tagRows = await db.select({ tagId: noteTag.tagId }).from(noteTag).where(eq(noteTag.noteId, noteId));
  return toNoteDto(updated[0]!, tagRows.map((row) => row.tagId));
}

export async function purgeNote(userId: string, noteId: string): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: note.id, deletedAt: note.deletedAt })
      .from(note)
      .where(and(eq(note.id, noteId), eq(note.userId, userId)))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw Errors.notFound("Заметка не найдена");
    if (!existing.deletedAt) throw Errors.conflict("Сначала переместите заметку в корзину");
    await tx
      .delete(favorite)
      .where(and(eq(favorite.userId, userId), eq(favorite.targetType, "note"), eq(favorite.targetId, noteId)));
    await tx.delete(note).where(and(eq(note.id, noteId), eq(note.userId, userId)));
  });
}

export async function emptyTrash(userId: string): Promise<{ items: number; notes: number }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const trashedItems = await tx
      .select({ id: vaultItem.id })
      .from(vaultItem)
      .where(and(eq(vaultItem.userId, userId), isNotNull(vaultItem.deletedAt)));
    const trashedNotes = await tx
      .select({ id: note.id })
      .from(note)
      .where(and(eq(note.userId, userId), isNotNull(note.deletedAt)));
    const itemIds = trashedItems.map((row) => row.id);
    const noteIds = trashedNotes.map((row) => row.id);
    if (itemIds.length > 0) {
      await tx
        .delete(favorite)
        .where(and(eq(favorite.userId, userId), eq(favorite.targetType, "item"), inArray(favorite.targetId, itemIds)));
      await tx.delete(vaultItem).where(and(eq(vaultItem.userId, userId), inArray(vaultItem.id, itemIds)));
    }
    if (noteIds.length > 0) {
      await tx
        .delete(favorite)
        .where(and(eq(favorite.userId, userId), eq(favorite.targetType, "note"), inArray(favorite.targetId, noteIds)));
      await tx.delete(note).where(and(eq(note.userId, userId), inArray(note.id, noteIds)));
    }
    return { items: itemIds.length, notes: noteIds.length };
  });
}

export async function listTrashedIds(userId: string): Promise<{ items: string[]; notes: string[] }> {
  const db = getDb();
  const [items, notes] = await Promise.all([
    db
      .select({ id: vaultItem.id })
      .from(vaultItem)
      .where(and(eq(vaultItem.userId, userId), isNotNull(vaultItem.deletedAt))),
    db
      .select({ id: note.id })
      .from(note)
      .where(and(eq(note.userId, userId), isNotNull(note.deletedAt))),
  ]);
  return { items: items.map((row) => row.id), notes: notes.map((row) => row.id) };
}

export async function listRecentNotes(userId: string, limit = 5): Promise<Array<{ id: string; updatedAt: string }>> {
  const rows = await getDb()
    .select({ id: note.id, updatedAt: note.updatedAt })
    .from(note)
    .where(and(eq(note.userId, userId), isNull(note.deletedAt)))
    .orderBy(desc(note.updatedAt))
    .limit(limit);
  return rows.map((row) => ({ id: row.id, updatedAt: row.updatedAt.toISOString() }));
}
