"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Copy, FileText, KeyRound, LockKeyhole, Plus, Star } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useVault, favoriteKey } from "@/components/vault/vault-provider";
import { CategoryIcon, hexWithAlpha } from "@/components/vault/category-icon";
import { copySecret } from "@/lib/clipboard";
import { getItemLogin, getItemSecret, getItemSubtitle } from "@/lib/items/registry";
import { cn, copyText, formatRelative } from "@/lib/utils";

export default function FavoritesPage() {
  const vault = useVault();
  const router = useRouter();

  const categoryById = React.useMemo(() => new Map(vault.categories.map((c) => [c.dto.id, c])), [vault.categories]);
  const notebookById = React.useMemo(() => new Map(vault.notebooks.map((n) => [n.dto.id, n])), [vault.notebooks]);

  const favoriteItems = React.useMemo(
    () =>
      vault.items
        .filter((item) => !item.dto.deletedAt && vault.favorites.has(favoriteKey("item", item.dto.id)))
        .sort((a, b) => a.payload.title.localeCompare(b.payload.title, "ru")),
    [vault.items, vault.favorites],
  );
  const favoriteNotes = React.useMemo(
    () =>
      vault.notes
        .filter((note) => !note.dto.deletedAt && vault.favorites.has(favoriteKey("note", note.dto.id)))
        .sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt)),
    [vault.notes, vault.favorites],
  );

  const removeFavorite = async (type: "item" | "note", id: string) => {
    try {
      await vault.toggleFavorite(type, id);
      toast.success("Убрано из избранного");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось изменить избранное");
    }
  };

  const copyLogin = async (value: string) => {
    if (!value) return toast.error("В записи нет логина");
    if (await copyText(value)) toast.success("Логин скопирован");
  };

  const copyPassword = async (value: string) => {
    if (!value) return toast.error("В записи нет пароля");
    const ok = await copySecret(value, {
      clearAfterMs: 30_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) toast.success("Пароль скопирован", { description: "Буфер обмена очистится через 30 секунд." });
  };

  const total = favoriteItems.length + favoriteNotes.length;

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Быстрый доступ"
        title="Избранное"
        description="Записи и заметки, отмеченные звёздочкой. Список хранится в зашифрованной синхронизации и доступен только после разблокировки."
        actions={
          <Button variant="outline" onClick={() => router.push("/vault")}>
            <KeyRound /> К хранилищу
          </Button>
        }
      />

      {total === 0 ? (
        <EmptyState
          icon={<Star className="size-5" />}
          title="В избранном пока ничего нет"
          description="Отметьте важные записи или заметки звёздочкой — они появятся здесь для быстрого доступа."
          action={
            <Button onClick={() => router.push("/vault")}>
              <Plus /> Перейти в хранилище
            </Button>
          }
        />
      ) : (
        <div className="space-y-7">
          {favoriteItems.length > 0 ? (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <KeyRound className="size-4 text-primary" /> Записи
                </h2>
                <Badge variant="secondary">{favoriteItems.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
                {favoriteItems.map((item) => {
                  const category = item.dto.categoryId ? categoryById.get(item.dto.categoryId) : undefined;
                  const login = getItemLogin(item.payload);
                  const secret = getItemSecret(item.payload);
                  return (
                    <Card key={item.dto.id} className="group transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)]">
                      <CardContent className="flex h-full flex-col gap-3 p-4 sm:p-5">
                        <div className="flex items-start gap-3">
                          <span
                            className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
                            style={
                              category
                                ? {
                                    backgroundColor: hexWithAlpha(category.payload.color, "1a"),
                                    color: category.payload.color,
                                    borderColor: hexWithAlpha(category.payload.color, "33"),
                                  }
                                : { backgroundColor: "var(--secondary)", color: "var(--primary)" }
                            }
                          >
                            <CategoryIcon name={category?.payload.icon ?? "key"} className="size-[18px]" />
                          </span>
                          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => vault.openItemDialog(item.dto.id)}>
                            <span className="block truncate text-sm font-bold">{item.payload.title || "Без названия"}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {getItemSubtitle(item.payload) || category?.payload.name || "Запись"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeFavorite("item", item.dto.id)}
                            className="rounded-lg p-1.5 text-warning transition-colors hover:bg-secondary"
                            aria-label="Убрать из избранного"
                            title="Убрать из избранного"
                          >
                            <Star className="size-4 fill-current" />
                          </button>
                        </div>
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                          <span className="text-[11px] text-muted-foreground">{formatRelative(item.dto.updatedAt)}</span>
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="iconSm" onClick={() => void copyLogin(login)} aria-label="Копировать логин" title="Копировать логин">
                              <Copy />
                            </Button>
                            <Button variant="ghost" size="iconSm" onClick={() => void copyPassword(secret)} aria-label="Копировать пароль" title="Копировать пароль">
                              <LockKeyhole />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => vault.openItemDialog(item.dto.id)}>
                              Открыть <ArrowRight />
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </section>
          ) : null}

          {favoriteNotes.length > 0 ? (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <FileText className="size-4 text-primary" /> Заметки
                </h2>
                <Badge variant="secondary">{favoriteNotes.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
                {favoriteNotes.map((note) => {
                  const notebook = note.dto.notebookId ? notebookById.get(note.dto.notebookId) : undefined;
                  return (
                    <Card key={note.dto.id} className="group transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)]">
                      <CardContent className="flex h-full flex-col gap-3 p-4 sm:p-5">
                        <div className="flex items-start gap-3">
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                            <FileText className="size-[18px]" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold">{note.payload.title || "Без названия"}</p>
                            <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                              {note.payload.content.replace(/\s+/g, " ").trim().slice(0, 120) || "Пустая заметка"}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void removeFavorite("note", note.dto.id)}
                            className="rounded-lg p-1.5 text-warning transition-colors hover:bg-secondary"
                            aria-label="Убрать из избранного"
                            title="Убрать из избранного"
                          >
                            <Star className="size-4 fill-current" />
                          </button>
                        </div>
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                          <span className={cn("min-w-0 truncate text-[11px] text-muted-foreground")}>
                            {notebook ? `${notebook.payload.name} · ` : ""}
                            {formatRelative(note.dto.updatedAt)}
                          </span>
                          <Link
                            href={`/notes?note=${note.dto.id}`}
                            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
                          >
                            Открыть <ArrowRight className="size-3.5" />
                          </Link>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
