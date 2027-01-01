"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, FolderClosed, FolderPlus, Hash, Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { useVault, type CategoryEntity } from "@/components/vault/vault-provider";
import { CATEGORY_ICON_MAP, CategoryIcon, hexWithAlpha } from "@/components/vault/category-icon";
import { errorMessage } from "@/lib/client-api";
import { CATEGORY_COLOR_OPTIONS, CATEGORY_ICON_OPTIONS } from "@/lib/category-presets";
import { cn, pluralRu } from "@/lib/utils";

const NO_PARENT = "__root__";

type CategoryDraft = {
  name: string;
  description: string;
  icon: string;
  color: string;
  parentId: string;
};

function descendantIds(categories: CategoryEntity[], rootId: string): Set<string> {
  const result = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.dto.parentId && (category.dto.parentId === rootId || result.has(category.dto.parentId)) && !result.has(category.dto.id)) {
        result.add(category.dto.id);
        changed = true;
      }
    }
  }
  return result;
}

function categoryPath(categories: CategoryEntity[], id: string): string {
  const map = new Map(categories.map((c) => [c.dto.id, c]));
  const parts: string[] = [];
  let current: string | null = id;
  let guard = 0;
  while (current && guard < 10) {
    const node = map.get(current);
    if (!node) break;
    parts.unshift(node.payload.name);
    current = node.dto.parentId;
    guard += 1;
  }
  return parts.join(" / ");
}

function orderCategories(categories: CategoryEntity[]): Array<{ category: CategoryEntity; depth: number }> {
  const ids = new Set(categories.map((c) => c.dto.id));
  const children = new Map<string | null, CategoryEntity[]>();
  for (const category of categories) {
    const parentKey = category.dto.parentId && ids.has(category.dto.parentId) && category.dto.parentId !== category.dto.id ? category.dto.parentId : null;
    const list = children.get(parentKey) ?? [];
    list.push(category);
    children.set(parentKey, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.payload.name.localeCompare(b.payload.name, "ru"));
  const result: Array<{ category: CategoryEntity; depth: number }> = [];
  const visited = new Set<string>();
  const visit = (parentKey: string | null, depth: number) => {
    for (const category of children.get(parentKey) ?? []) {
      if (visited.has(category.dto.id)) continue;
      visited.add(category.dto.id);
      result.push({ category, depth });
      if (depth < 12) visit(category.dto.id, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}

function CategoryFormDialog({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: CategoryEntity | null;
  onClose: () => void;
}) {
  const vault = useVault();
  const [draft, setDraft] = React.useState<CategoryDraft>({ name: "", description: "", icon: "folder", color: "#0f5c46", parentId: NO_PARENT });
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setDraft({
        name: editing.payload.name,
        description: editing.payload.description ?? "",
        icon: editing.payload.icon || "folder",
        color: editing.payload.color || "#0f5c46",
        parentId: editing.dto.parentId ?? NO_PARENT,
      });
    } else {
      setDraft({ name: "", description: "", icon: "folder", color: "#0f5c46", parentId: NO_PARENT });
    }
  }, [open, editing]);

  const blockedParents = React.useMemo(() => {
    if (!editing) return new Set<string>();
    const blocked = descendantIds(vault.categories, editing.dto.id);
    blocked.add(editing.dto.id);
    return blocked;
  }, [editing, vault.categories]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const name = draft.name.trim();
    if (!name) {
      setError("Введите название категории");
      return;
    }
    if (name.length > 60) {
      setError("Название не должно превышать 60 символов");
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      name,
      description: draft.description.trim().slice(0, 240),
      icon: draft.icon,
      color: draft.color,
    };
    const parentId = draft.parentId === NO_PARENT ? null : draft.parentId;
    try {
      if (editing) {
        await vault.updateCategory(editing.dto.id, payload, parentId);
        toast.success("Категория обновлена");
      } else {
        await vault.createCategory(payload, parentId);
        toast.success("Категория создана");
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
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Редактировать категорию" : "Новая категория"}</DialogTitle>
          <DialogDescription>Название, описание, иконка и цвет шифруются в браузере перед сохранением.</DialogDescription>
        </DialogHeader>
        <form id="category-form" onSubmit={submit} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5" noValidate>
          <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-muted/30 p-3.5">
            <span
              className="flex size-11 shrink-0 items-center justify-center rounded-2xl border"
              style={{ backgroundColor: hexWithAlpha(draft.color, "1a"), color: draft.color, borderColor: hexWithAlpha(draft.color, "33") }}
            >
              <CategoryIcon name={draft.icon} className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{draft.name.trim() || "Название категории"}</p>
              <p className="truncate text-xs text-muted-foreground">{draft.description.trim() || "Описание появится здесь"}</p>
            </div>
          </div>

          <Field label="Название" htmlFor="category-name" hint={`${draft.name.trim().length}/60`}>
            <Input
              id="category-name"
              value={draft.name}
              onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value.slice(0, 60) }))}
              placeholder="Например, Рабочие сервисы"
              autoFocus
              maxLength={60}
            />
          </Field>
          <Field label="Описание" htmlFor="category-description" hint="Необязательно">
            <Textarea
              id="category-description"
              rows={2}
              value={draft.description}
              onChange={(event) => setDraft((prev) => ({ ...prev, description: event.target.value.slice(0, 240) }))}
              placeholder="Для чего эта категория"
              maxLength={240}
            />
          </Field>
          <Field label="Родительская категория" htmlFor="category-parent" hint="Поддерживается вложенность">
            <Select value={draft.parentId} onValueChange={(value) => setDraft((prev) => ({ ...prev, parentId: value }))}>
              <SelectTrigger id="category-parent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PARENT}>Без родителя (верхний уровень)</SelectItem>
                {vault.categories
                  .filter((category) => !blockedParents.has(category.dto.id))
                  .map((category) => (
                    <SelectItem key={category.dto.id} value={category.dto.id}>
                      {categoryPath(vault.categories, category.dto.id)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>

          <div className="space-y-2">
            <p className="text-sm font-semibold leading-none text-foreground/90">Иконка</p>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-10 sm:gap-1.5">
              {CATEGORY_ICON_OPTIONS.map((iconName) => {
                const Icon = CATEGORY_ICON_MAP[iconName] ?? FolderClosed;
                const active = draft.icon === iconName;
                return (
                  <button
                    key={iconName}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, icon: iconName }))}
                    className={cn(
                      "flex aspect-square items-center justify-center rounded-xl border transition-colors",
                      active ? "border-primary bg-primary text-primary-foreground shadow-sm" : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground",
                    )}
                    aria-label={`Иконка ${iconName}`}
                    aria-pressed={active}
                  >
                    <Icon className="size-[18px]" />
                  </button>
                );
              })}
            </div>
          </div>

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
          <Button type="submit" form="category-form" disabled={saving}>
            {saving ? "Шифруем…" : editing ? "Сохранить изменения" : "Создать категорию"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function CategoriesPage() {
  const vault = useVault();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CategoryEntity | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<CategoryEntity | null>(null);
  const [deleteTagTarget, setDeleteTagTarget] = React.useState<{ id: string; name: string } | null>(null);

  const ordered = React.useMemo(() => orderCategories(vault.categories), [vault.categories]);
  const activeItems = React.useMemo(() => vault.items.filter((item) => !item.dto.deletedAt), [vault.items]);
  const itemCount = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activeItems) {
      if (item.dto.categoryId) counts.set(item.dto.categoryId, (counts.get(item.dto.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [activeItems]);
  const childCount = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const category of vault.categories) {
      if (category.dto.parentId) counts.set(category.dto.parentId, (counts.get(category.dto.parentId) ?? 0) + 1);
    }
    return counts;
  }, [vault.categories]);
  const tagUsage = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activeItems) for (const id of item.dto.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const note of vault.notes) if (!note.dto.deletedAt) for (const id of note.dto.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [activeItems, vault.notes]);

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (category: CategoryEntity) => {
    setEditing(category);
    setDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await vault.deleteCategory(deleteTarget.dto.id);
      toast.success("Категория удалена", { description: "Записи из неё остались в хранилище без категории." });
      setDeleteTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const confirmDeleteTag = async () => {
    if (!deleteTagTarget) return;
    try {
      await vault.deleteTag(deleteTagTarget.id);
      toast.success("Тег удалён");
      setDeleteTagTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Структура"
        title="Категории и теги"
        description="Категории и вложенные папки помогают раскладывать записи, а теги — быстро находить связанные сервисы."
        actions={
          <Button onClick={openCreate}>
            <Plus /> Новая категория
          </Button>
        }
      />

      {ordered.length === 0 ? (
        <EmptyState
          icon={<FolderPlus className="size-5" />}
          title="Категорий пока нет"
          description="Создайте категории для почты, серверов, работы или финансов. Можно вкладывать категории друг в друга."
          action={
            <Button onClick={openCreate}>
              <Plus /> Создать категорию
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {ordered.map(({ category, depth }) => {
            const count = itemCount.get(category.dto.id) ?? 0;
            const children = childCount.get(category.dto.id) ?? 0;
            return (
              <Card key={category.dto.id} className="group transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)]">
                <CardContent className="p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span
                      className="flex size-11 shrink-0 items-center justify-center rounded-2xl border"
                      style={{
                        backgroundColor: hexWithAlpha(category.payload.color || "#0f5c46", "1a"),
                        color: category.payload.color || "#0f5c46",
                        borderColor: hexWithAlpha(category.payload.color || "#0f5c46", "33"),
                      }}
                    >
                      <CategoryIcon name={category.payload.icon || "folder"} className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-base font-bold">{category.payload.name}</h3>
                        {depth > 0 ? <Badge variant="outline" className="shrink-0 normal-case tracking-normal">вложенная</Badge> : null}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {category.payload.description || "Без описания"}
                      </p>
                    </div>
                  </div>
                  {category.dto.parentId ? (
                    <p className="mt-3 truncate text-[11px] text-muted-foreground">
                      Родитель: <span className="font-semibold text-foreground/80">{categoryPath(vault.categories, category.dto.parentId)}</span>
                    </p>
                  ) : null}
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/70 pt-3.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">{count}</span> {pluralRu(count, "запись", "записи", "записей")}
                      {children > 0 ? (
                        <>
                          <span className="opacity-40">·</span>
                          <span>{children} влож.</span>
                        </>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="iconSm" onClick={() => openEdit(category)} aria-label={`Редактировать ${category.payload.name}`} title="Редактировать">
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={() => setDeleteTarget(category)}
                        aria-label={`Удалить ${category.payload.name}`}
                        title="Удалить"
                        className="hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Card>
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold">
                <Hash className="size-4 text-primary" /> Теги
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Теги создаются автоматически при добавлении к записям и заметкам.</p>
            </div>
            <span className="text-xs text-muted-foreground">Всего: {vault.tags.length}</span>
          </div>
          {vault.tags.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
              Тегов пока нет. Укажите теги при создании записи или заметки — например, «работа» или «важное».
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              {vault.tags.map((tag) => (
                <span key={tag.dto.id} className="group inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-1 pl-3 pr-1 text-xs font-semibold shadow-sm">
                  #{tag.payload.name}
                  <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">{tagUsage.get(tag.dto.id) ?? 0}</span>
                  <button
                    type="button"
                    onClick={() => setDeleteTagTarget({ id: tag.dto.id, name: tag.payload.name })}
                    className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Удалить тег ${tag.payload.name}`}
                    title="Удалить тег"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <CategoryFormDialog open={dialogOpen} editing={editing} onClose={() => setDialogOpen(false)} />

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить категорию «{deleteTarget?.payload.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Записи из этой категории останутся в хранилище без категории. Вложенные категории переместятся на её уровень.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Удалить категорию
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteTagTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTagTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить тег «{deleteTagTarget?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>Тег исчезнет из всех записей и заметок. Сами записи не изменятся.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDeleteTag()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Удалить тег
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
