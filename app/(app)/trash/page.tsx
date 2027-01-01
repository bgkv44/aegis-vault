"use client";

import * as React from "react";
import { toast } from "sonner";
import { FileText, KeyRound, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/dialog";
import { useVault } from "@/components/vault/vault-provider";
import { CategoryIcon } from "@/components/vault/category-icon";
import { getItemLogin, getItemTypeLabel } from "@/lib/items/registry";
import { errorMessage } from "@/lib/client-api";
import { formatDateTime, formatRelative, pluralRu } from "@/lib/utils";

type DeleteTarget = { kind: "item" | "note"; id: string; title: string };

export default function TrashPage() {
  const vault = useVault();
  const [tab, setTab] = React.useState<"items" | "notes">("items");
  const [purgeTarget, setPurgeTarget] = React.useState<DeleteTarget | null>(null);
  const [emptyOpen, setEmptyOpen] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const categoryById = React.useMemo(() => new Map(vault.categories.map((c) => [c.dto.id, c])), [vault.categories]);
  const notebookById = React.useMemo(() => new Map(vault.notebooks.map((n) => [n.dto.id, n])), [vault.notebooks]);

  const trashedItems = React.useMemo(
    () => vault.items.filter((item) => item.dto.deletedAt).sort((a, b) => (b.dto.deletedAt ?? "").localeCompare(a.dto.deletedAt ?? "")),
    [vault.items],
  );
  const trashedNotes = React.useMemo(
    () => vault.notes.filter((note) => note.dto.deletedAt).sort((a, b) => (b.dto.deletedAt ?? "").localeCompare(a.dto.deletedAt ?? "")),
    [vault.notes],
  );
  const total = trashedItems.length + trashedNotes.length;

  const restoreItem = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await vault.restoreItem(id);
      toast.success("Запись восстановлена");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const restoreNote = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await vault.restoreNote(id);
      toast.success("Заметка восстановлена");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const confirmPurge = async () => {
    if (!purgeTarget) return;
    try {
      if (purgeTarget.kind === "item") await vault.purgeItem(purgeTarget.id);
      else await vault.purgeNote(purgeTarget.id);
      toast.success("Удалено безвозвратно");
      setPurgeTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const confirmEmpty = async () => {
    try {
      const result = await vault.emptyTrash();
      toast.success("Корзина очищена", {
        description: `Удалено безвозвратно: ${result.items} ${pluralRu(result.items, "запись", "записи", "записей")}, ${result.notes} ${pluralRu(result.notes, "заметка", "заметки", "заметок")}.`,
      });
      setEmptyOpen(false);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Удалённые данные"
        title="Корзина"
        description="Записи и заметки в корзине остаются зашифрованными. Восстановите их или удалите безвозвратно."
        actions={
          total > 0 ? (
            <Button variant="outline" className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive" onClick={() => setEmptyOpen(true)}>
              <Trash2 /> Очистить корзину
            </Button>
          ) : null
        }
      />

      {total === 0 ? (
        <EmptyState
          icon={<Trash2 className="size-5" />}
          title="Корзина пуста"
          description="Когда вы переместите запись или заметку в корзину, её можно будет восстановить здесь."
        />
      ) : (
        <div className="space-y-4">
          <Tabs value={tab} onValueChange={(value) => setTab(value as "items" | "notes")}>
            <TabsList>
              <TabsTrigger value="items">
                <KeyRound className="size-3.5" /> Записи
                <span className="ml-1 rounded-full bg-background/70 px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">{trashedItems.length}</span>
              </TabsTrigger>
              <TabsTrigger value="notes">
                <FileText className="size-3.5" /> Заметки
                <span className="ml-1 rounded-full bg-background/70 px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">{trashedNotes.length}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {tab === "items" ? (
            trashedItems.length === 0 ? (
              <EmptyState icon={<KeyRound className="size-5" />} title="В корзине нет записей" description="Удалённые записи появятся здесь." />
            ) : (
              <Card>
                <ul className="divide-y divide-border/70">
                  {trashedItems.map((item) => {
                    const category = item.dto.categoryId ? categoryById.get(item.dto.categoryId) : undefined;
                    return (
                      <li key={item.dto.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                            <CategoryIcon name={category?.payload.icon ?? "key"} className="size-[18px]" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-sm font-bold">{item.payload.title || "Без названия"}</p>
                              {category ? <Badge variant="secondary" className="normal-case tracking-normal">{category.payload.name}</Badge> : null}
                            </div>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {getItemLogin(item.payload) || getItemTypeLabel(item.payload.type)}
                              <span className="mx-1.5 opacity-40">·</span>
                              Удалено {formatRelative(item.dto.deletedAt)} <span className="hidden sm:inline">({formatDateTime(item.dto.deletedAt)})</span>
                            </p>
                          </div>
                        </div>
                        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                          <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => void restoreItem(item.dto.id)} disabled={busyId === item.dto.id}>
                            <RotateCcw /> Восстановить
                          </Button>
                          <Button
                            variant="ghost"
                            size="iconSm"
                            onClick={() => setPurgeTarget({ kind: "item", id: item.dto.id, title: item.payload.title || "Без названия" })}
                            aria-label="Удалить безвозвратно"
                            title="Удалить безвозвратно"
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )
          ) : trashedNotes.length === 0 ? (
            <EmptyState icon={<FileText className="size-5" />} title="В корзине нет заметок" description="Удалённые заметки появятся здесь." />
          ) : (
            <Card>
              <ul className="divide-y divide-border/70">
                {trashedNotes.map((note) => {
                  const notebook = note.dto.notebookId ? notebookById.get(note.dto.notebookId) : undefined;
                  return (
                    <li key={note.dto.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                          <FileText className="size-[18px]" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-bold">{note.payload.title || "Без названия"}</p>
                            {notebook ? <Badge variant="secondary" className="normal-case tracking-normal">{notebook.payload.name}</Badge> : null}
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                            {note.payload.content.replace(/\s+/g, " ").trim().slice(0, 100) || "Пустая заметка"}
                            <span className="mx-1.5 opacity-40">·</span>
                            Удалено {formatRelative(note.dto.deletedAt)}
                          </p>
                        </div>
                      </div>
                      <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                        <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => void restoreNote(note.dto.id)} disabled={busyId === note.dto.id}>
                          <RotateCcw /> Восстановить
                        </Button>
                        <Button
                          variant="ghost"
                          size="iconSm"
                          onClick={() => setPurgeTarget({ kind: "note", id: note.dto.id, title: note.payload.title || "Без названия" })}
                          aria-label="Удалить безвозвратно"
                          title="Удалить безвозвратно"
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      )}

      <AlertDialog open={purgeTarget !== null} onOpenChange={(open) => (open ? null : setPurgeTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
              <TriangleAlert className="size-5" />
            </div>
            <AlertDialogTitle>Удалить безвозвратно?</AlertDialogTitle>
            <AlertDialogDescription>
              {purgeTarget?.kind === "item" ? "Запись" : "Заметка"} «{purgeTarget?.title}» и её история будут удалены из базы навсегда. Это действие нельзя отменить.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmPurge();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Удалить навсегда
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={emptyOpen} onOpenChange={setEmptyOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
              <TriangleAlert className="size-5" />
            </div>
            <AlertDialogTitle>Очистить корзину полностью?</AlertDialogTitle>
            <AlertDialogDescription>
              Будет безвозвратно удалено {trashedItems.length} {pluralRu(trashedItems.length, "запись", "записи", "записей")} и {trashedNotes.length}{" "}
              {pluralRu(trashedNotes.length, "заметка", "заметки", "заметок")} вместе с историей изменений. Восстановить их будет невозможно.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmEmpty();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Очистить корзину
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
