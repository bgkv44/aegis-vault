"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Check, NotebookPen, NotebookTabs, Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { useVault, type NotebookEntity } from "@/components/vault/vault-provider";
import { CATEGORY_COLOR_OPTIONS } from "@/lib/category-presets";
import { errorMessage } from "@/lib/client-api";
import { cn, formatRelative, pluralRu } from "@/lib/utils";

type NotebookDraft = { name: string; description: string; color: string };

function NotebookDialog({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: NotebookEntity | null;
  onClose: () => void;
}) {
  const vault = useVault();
  const [draft, setDraft] = React.useState<NotebookDraft>({ name: "", description: "", color: "#0f5c46" });
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setDraft({
        name: editing.payload.name,
        description: editing.payload.description ?? "",
        color: editing.payload.color || "#0f5c46",
      });
    } else {
      setDraft({ name: "", description: "", color: "#0f5c46" });
    }
  }, [open, editing]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const name = draft.name.trim();
    if (!name) {
      setError("Введите название блокнота");
      return;
    }
    if (name.length > 80) {
      setError("Название не должно превышать 80 символов");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = { name, description: draft.description.trim().slice(0, 300), color: draft.color };
      if (editing) {
        await vault.updateNotebook(editing.dto.id, payload);
        toast.success("Блокнот обновлён");
      } else {
        await vault.createNotebook(payload);
        toast.success("Блокнот создан");
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Редактировать блокнот" : "Новый блокнот"}</DialogTitle>
          <DialogDescription>Блокноты группируют заметки. Их названия и описания тоже шифруются в браузере.</DialogDescription>
        </DialogHeader>
        <form id="notebook-form" onSubmit={submit} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5" noValidate>
          <Field label="Название" htmlFor="notebook-name" hint={`${draft.name.trim().length}/80`}>
            <Input
              id="notebook-name"
              value={draft.name}
              onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value.slice(0, 80) }))}
              placeholder="Например, Инфраструктура"
              autoFocus
              maxLength={80}
            />
          </Field>
          <Field label="Описание" htmlFor="notebook-description" hint="Необязательно">
            <Textarea
              id="notebook-description"
              rows={2}
              value={draft.description}
              onChange={(event) => setDraft((prev) => ({ ...prev, description: event.target.value.slice(0, 300) }))}
              placeholder="Какие заметки хранятся в блокноте"
              maxLength={300}
            />
          </Field>
          <div className="space-y-2">
            <p className="text-sm font-semibold leading-none text-foreground/90">Цвет</p>
            <div className="flex flex-wrap gap-2">
              {CATEGORY_COLOR_OPTIONS.map((color) => {
                const active = draft.color === color;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, color }))}
                    className={cn(
                      "flex size-9 items-center justify-center rounded-full ring-offset-2 ring-offset-card transition-all sm:size-8",
                      active ? "ring-2 ring-ring" : "hover:scale-110",
                    )}
                    style={{ backgroundColor: color }}
                    aria-label={`Цвет ${color}`}
                    aria-pressed={active}
                  >
                    {active ? <Check className="size-4 text-white drop-shadow" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
          {error ? <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p> : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Отмена
          </Button>
          <Button type="submit" form="notebook-form" disabled={saving}>
            {saving ? "Шифруем…" : editing ? "Сохранить изменения" : "Создать блокнот"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function NotebooksPage() {
  const vault = useVault();
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<NotebookEntity | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<NotebookEntity | null>(null);

  const counts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const note of vault.notes) {
      if (note.dto.deletedAt || !note.dto.notebookId) continue;
      map.set(note.dto.notebookId, (map.get(note.dto.notebookId) ?? 0) + 1);
    }
    return map;
  }, [vault.notes]);

  const notebooks = React.useMemo(
    () => [...vault.notebooks].sort((a, b) => a.payload.name.localeCompare(b.payload.name, "ru")),
    [vault.notebooks],
  );

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (notebook: NotebookEntity) => {
    setEditing(notebook);
    setDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await vault.deleteNotebook(deleteTarget.dto.id);
      toast.success("Блокнот удалён", { description: "Заметки из него остались в хранилище без блокнота." });
      setDeleteTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Заметки"
        title="Блокноты"
        description="Тематические блокноты для заметок, инструкций и конфигураций. Названия, описания и содержимое шифруются на клиенте."
        actions={
          <Button onClick={openCreate}>
            <Plus /> Новый блокнот
          </Button>
        }
      />

      {notebooks.length === 0 ? (
        <EmptyState
          icon={<NotebookTabs className="size-5" />}
          title="Блокнотов пока нет"
          description="Создайте блокнот, например «Работа», «Серверы» или «Дом», и группируйте в нём заметки."
          action={
            <Button onClick={openCreate}>
              <Plus /> Создать блокнот
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {notebooks.map((notebook) => {
            const color = notebook.payload.color || "#0f5c46";
            const count = counts.get(notebook.dto.id) ?? 0;
            return (
              <Card key={notebook.dto.id} className="group flex flex-col transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)]">
                <CardContent className="flex flex-1 flex-col p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span
                      className="flex size-11 shrink-0 items-center justify-center rounded-2xl border"
                      style={{ backgroundColor: `${color}1a`, color, borderColor: `${color}33` }}
                    >
                      <NotebookPen className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-base font-bold">{notebook.payload.name}</h3>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {notebook.payload.description || "Без описания"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button variant="ghost" size="iconSm" onClick={() => openEdit(notebook)} aria-label={`Редактировать ${notebook.payload.name}`} title="Редактировать">
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={() => setDeleteTarget(notebook)}
                        aria-label={`Удалить ${notebook.payload.name}`}
                        title="Удалить"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/70 pt-3.5">
                    <div className="text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">{count}</span> {pluralRu(count, "заметка", "заметки", "заметок")}
                      <span className="mx-1.5 opacity-40">·</span>
                      {formatRelative(notebook.dto.updatedAt)}
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => router.push(`/notes?notebook=${notebook.dto.id}`)}>
                      Открыть <ArrowRight />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <NotebookDialog open={dialogOpen} editing={editing} onClose={() => setDialogOpen(false)} />

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить блокнот «{deleteTarget?.payload.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Заметки из этого блокнота не удалятся — они останутся в разделе «Заметки» без блокнота.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Удалить блокнот
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
