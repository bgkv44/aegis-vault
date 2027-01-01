"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command, CornerDownLeft, FileText, Folder, Hash, Search, Star } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useVault, favoriteKey } from "@/components/vault/vault-provider";
import { ItemTypeIcon } from "@/components/vault/item-type-icon";
import { getItemLogin, getItemSearchText, getItemTypeIcon, getItemTypeLabel } from "@/lib/items/registry";
import { truncate, cn } from "@/lib/utils";

type ResultGroup = {
  key: string;
  label: string;
  items: Array<{
    id: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    onSelect: () => void;
  }>;
};

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const vault = useVault();
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const deferredQuery = React.useDeferredValue(query);

  React.useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [open]);

  const categoryById = React.useMemo(() => new Map(vault.categories.map((c) => [c.dto.id, c])), [vault.categories]);
  const tagById = React.useMemo(() => new Map(vault.tags.map((t) => [t.dto.id, t])), [vault.tags]);
  const notebookById = React.useMemo(() => new Map(vault.notebooks.map((n) => [n.dto.id, n])), [vault.notebooks]);

  const groups = React.useMemo<ResultGroup[]>(() => {
    if (vault.status !== "unlocked") return [];
    const q = deferredQuery.trim().toLowerCase();
    const activeItems = vault.items.filter((item) => !item.dto.deletedAt);
    const activeNotes = vault.notes.filter((note) => !note.dto.deletedAt);

    const itemHaystack = (entity: (typeof activeItems)[number]) => {
      const cat = entity.dto.categoryId ? categoryById.get(entity.dto.categoryId)?.payload.name ?? "" : "";
      const tagNames = entity.dto.tagIds.map((id) => tagById.get(id)?.payload.name ?? "").join(" ");
      return [getItemSearchText(entity.payload), cat, tagNames].join(" ").toLowerCase();
    };
    const noteHaystack = (entity: (typeof activeNotes)[number]) => {
      const notebook = entity.dto.notebookId ? notebookById.get(entity.dto.notebookId)?.payload.name ?? "" : "";
      const tagNames = entity.dto.tagIds.map((id) => tagById.get(id)?.payload.name ?? "").join(" ");
      return [entity.payload.title, entity.payload.content, notebook, tagNames].join(" ").toLowerCase();
    };

    const matchedItems = (q ? activeItems.filter((item) => itemHaystack(item).includes(q)) : [...activeItems].sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt)))
      .slice(0, q ? 8 : 5);
    const matchedNotes = (q ? activeNotes.filter((note) => noteHaystack(note).includes(q)) : [...activeNotes].sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt)))
      .slice(0, q ? 6 : 4);
    const matchedCategories = q ? vault.categories.filter((c) => c.payload.name.toLowerCase().includes(q)).slice(0, 5) : [];
    const matchedNotebooks = q ? vault.notebooks.filter((n) => n.payload.name.toLowerCase().includes(q)).slice(0, 5) : [];
    const matchedTags = q ? vault.tags.filter((t) => t.payload.name.toLowerCase().includes(q)).slice(0, 5) : [];

    const result: ResultGroup[] = [];
    if (matchedItems.length > 0) {
      result.push({
        key: "items",
        label: q ? "Записи" : "Недавние записи",
        items: matchedItems.map((item) => ({
          id: `item:${item.dto.id}`,
          title: item.payload.title || "Без названия",
          subtitle: [getItemTypeLabel(item.payload.type), getItemLogin(item.payload), item.dto.categoryId ? categoryById.get(item.dto.categoryId)?.payload.name : ""]
            .filter(Boolean)
            .join(" · "),
          icon: vault.favorites.has(favoriteKey("item", item.dto.id)) ? <Star className="size-4 fill-current text-warning" /> : <ItemTypeIcon icon={getItemTypeIcon(item.payload.type)} className="size-4" />,
          onSelect: () => {
            onOpenChange(false);
            vault.openItemDialog(item.dto.id);
          },
        })),
      });
    }
    if (matchedNotes.length > 0) {
      result.push({
        key: "notes",
        label: q ? "Заметки" : "Недавние заметки",
        items: matchedNotes.map((note) => ({
          id: `note:${note.dto.id}`,
          title: note.payload.title || "Без названия",
          subtitle: [note.payload.type === "code" ? note.payload.language : "Заметка", note.dto.notebookId ? notebookById.get(note.dto.notebookId)?.payload.name : ""]
            .filter(Boolean)
            .join(" · "),
          icon: <FileText className="size-4" />,
          onSelect: () => {
            onOpenChange(false);
            router.push(`/notes?note=${note.dto.id}`);
          },
        })),
      });
    }
    if (matchedCategories.length > 0) {
      result.push({
        key: "categories",
        label: "Категории",
        items: matchedCategories.map((category) => ({
          id: `cat:${category.dto.id}`,
          title: category.payload.name,
          subtitle: "Категория",
          icon: <Folder className="size-4" />,
          onSelect: () => {
            onOpenChange(false);
            router.push("/categories");
          },
        })),
      });
    }
    if (matchedNotebooks.length > 0) {
      result.push({
        key: "notebooks",
        label: "Блокноты",
        items: matchedNotebooks.map((notebook) => ({
          id: `nb:${notebook.dto.id}`,
          title: notebook.payload.name,
          subtitle: "Блокнот",
          icon: <FileText className="size-4" />,
          onSelect: () => {
            onOpenChange(false);
            router.push("/notebooks");
          },
        })),
      });
    }
    if (matchedTags.length > 0) {
      result.push({
        key: "tags",
        label: "Теги",
        items: matchedTags.map((tag) => ({
          id: `tag:${tag.dto.id}`,
          title: tag.payload.name,
          subtitle: "Тег",
          icon: <Hash className="size-4" />,
          onSelect: () => {
            onOpenChange(false);
            router.push(`/vault?tag=${tag.dto.id}`);
          },
        })),
      });
    }
    return result;
  }, [deferredQuery, vault, categoryById, tagById, notebookById, onOpenChange, router]);

  const flat = React.useMemo(() => groups.flatMap((group) => group.items), [groups]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [deferredQuery, open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, Math.max(flat.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      flat[activeIndex]?.onSelect();
    }
  };

  let runningIndex = -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showClose={false} className="max-w-2xl p-0 max-sm:inset-x-2 max-sm:bottom-auto max-sm:top-2 max-sm:w-auto max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-2xl max-sm:border max-sm:pb-0 sm:top-[12%] sm:translate-y-0" onKeyDown={onKeyDown}>
        <DialogHeader className="sr-only">
          <DialogTitle>Глобальный поиск</DialogTitle>
          <DialogDescription>Поиск по расшифрованным данным хранилища</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Название сайта, логин, категория, тег, заметка…"
            className="h-7 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground/70"
            aria-label="Поиск по хранилищу"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="hidden shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 font-mono text-[10px] font-semibold text-muted-foreground sm:inline-flex">
            Esc
          </kbd>
        </div>
        <div className="max-h-[55dvh] overflow-y-auto px-2.5 py-3 sm:max-h-[60dvh]">
          {flat.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                <Search className="size-5" />
              </div>
              <p className="text-sm font-semibold">{query ? "Ничего не найдено" : "В хранилище пока пусто"}</p>
              <p className="mt-1 text-xs text-muted-foreground">Поиск работает локально по расшифрованным данным в памяти браузера.</p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className="mb-3 last:mb-0">
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{group.label}</div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    runningIndex += 1;
                    const index = runningIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={item.onSelect}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                          activeIndex === index ? "bg-secondary text-foreground" : "text-foreground/85 hover:bg-secondary/60",
                        )}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary shadow-sm ring-1 ring-border/70">
                          {item.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{item.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">{truncate(item.subtitle, 70)}</span>
                        </span>
                        {activeIndex === index ? <CornerDownLeft className="size-4 shrink-0 text-muted-foreground" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-5 py-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Command className="size-3.5" /> Поиск только по расшифрованным данным · ничего не отправляется на сервер
          </span>
          <span className="hidden items-center gap-2 sm:inline-flex">
            <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono">↑↓</kbd> выбрать
            <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono">Enter</kbd> открыть
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
