"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Code,
  Copy,
  Eye,
  FileText,
  Loader2,
  Lock,
  NotebookTabs,
  Pencil,
  Plus,
  Save,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { useVault, favoriteKey, type NoteEntity } from "@/components/vault/vault-provider";
import { copySecret } from "@/lib/clipboard";
import { errorMessage } from "@/lib/client-api";
import { NOTE_LANGUAGES, escapeHtml, highlightCode } from "@/lib/prism";
import type { NoteType, NotePayload } from "@/lib/types";
import { cn, formatRelative, formatTime, pluralRu } from "@/lib/utils";

const ALL = "__all__";
const NO_NOTEBOOK = "__none__";

const NOTE_TYPES: Array<{ value: NoteType; label: string }> = [
  { value: "text", label: "Текстовая заметка" },
  { value: "private", label: "Приватная заметка" },
  { value: "notebook", label: "Запись блокнота" },
  { value: "code", label: "Фрагмент кода" },
  { value: "config", label: "Конфигурация" },
  { value: "instruction", label: "Инструкция" },
  { value: "list", label: "Список" },
  { value: "custom", label: "Произвольный текст" },
];

function typeLabel(type: NoteType): string {
  return NOTE_TYPES.find((entry) => entry.value === type)?.label ?? "Заметка";
}

type Draft = {
  title: string;
  content: string;
  type: NoteType;
  language: string;
  notebookId: string | null;
  tags: string;
};

const EMPTY_DRAFT: Draft = {
  title: "",
  content: "",
  type: "text",
  language: "plaintext",
  notebookId: null,
  tags: "",
};

function parseTags(value: string): string[] {
  return [...new Set(value.split(",").map((tag) => tag.trim()).filter(Boolean))].slice(0, 40);
}

function draftFromNote(note: NoteEntity, tagNames: Map<string, string>): Draft {
  const payload = note.payload;
  return {
    title: payload.title ?? "",
    content: payload.content ?? "",
    type: (payload.type ?? "text") as NoteType,
    language: payload.language || "plaintext",
    notebookId: note.dto.notebookId,
    tags: note.dto.tagIds.map((id) => tagNames.get(id) ?? "").filter(Boolean).join(", "),
  };
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

function NotePreview({ content, language, isCode }: { content: string; language: string; isCode: boolean }) {
  const deferred = React.useDeferredValue(content);
  const deferredLanguage = React.useDeferredValue(language);
  const [html, setHtml] = React.useState("");

  React.useEffect(() => {
    if (!isCode) return;
    let cancelled = false;
    highlightCode(deferred, deferredLanguage).then((result) => {
      if (!cancelled) setHtml(result);
    });
    return () => {
      cancelled = true;
    };
  }, [deferred, deferredLanguage, isCode]);

  if (!deferred.trim()) {
    return (
      <div className="flex min-h-[300px] items-center sm:min-h-[420px] justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">
        Нечего показывать — добавьте текст в редакторе
      </div>
    );
  }

  if (!isCode) {
    return (
      <pre className="min-h-[300px] whitespace-pre-wrap sm:min-h-[420px] break-words rounded-xl border border-border bg-muted/30 p-4 font-sans text-sm leading-relaxed text-foreground">
        {deferred}
      </pre>
    );
  }

  return (
    <pre className="code-preview min-h-[300px] overflow-x-auto sm:min-h-[420px] rounded-xl border border-border bg-[#0b1512] p-4 font-mono text-[13px] leading-relaxed text-[#e6f0ea]">
      <code dangerouslySetInnerHTML={{ __html: html || escapeHtml(deferred) }} />
    </pre>
  );
}

export function NotesClient() {
  const vault = useVault();
  const router = useRouter();
  const searchParams = useSearchParams();
  const updateNote = vault.updateNote;

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [draft, setDraftState] = React.useState<Draft>(EMPTY_DRAFT);
  const [dirty, setDirty] = React.useState(false);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = React.useState<string | null>(null);
  const [saveTick, setSaveTick] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [viewTab, setViewTab] = React.useState<"editor" | "preview">("editor");

  const [search, setSearch] = React.useState("");
  const [notebookFilter, setNotebookFilter] = React.useState(ALL);
  const [typeFilter, setTypeFilter] = React.useState(ALL);
  const [favoritesOnly, setFavoritesOnly] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<{ id: string; title: string } | null>(null);

  const selectedIdRef = React.useRef<string | null>(null);
  const draftRef = React.useRef<Draft>(EMPTY_DRAFT);
  const dirtyRef = React.useRef(false);
  const savingRef = React.useRef(false);
  const notesRef = React.useRef<NoteEntity[]>(vault.notes);
  const tagNamesRef = React.useRef<Map<string, string>>(new Map());
  const flushRef = React.useRef<() => Promise<boolean>>(async () => true);

  selectedIdRef.current = selectedId;
  notesRef.current = vault.notes;

  const tagNames = React.useMemo(() => new Map(vault.tags.map((tag) => [tag.dto.id, tag.payload.name])), [vault.tags]);
  tagNamesRef.current = tagNames;
  const notebookById = React.useMemo(() => new Map(vault.notebooks.map((nb) => [nb.dto.id, nb])), [vault.notebooks]);

  const activeNotes = React.useMemo(() => vault.notes.filter((note) => !note.dto.deletedAt), [vault.notes]);
  const selectedNote = React.useMemo(
    () => (selectedId ? activeNotes.find((note) => note.dto.id === selectedId) : undefined),
    [activeNotes, selectedId],
  );

  const applyPatch = React.useCallback((patch: Partial<Draft>) => {
    setDraftState((prev) => {
      const next = { ...prev, ...patch };
      draftRef.current = next;
      return next;
    });
    dirtyRef.current = true;
    setDirty(true);
    setSaveState("dirty");
  }, []);

  const flushSave = React.useCallback(async (): Promise<boolean> => {
    if (!dirtyRef.current) return true;
    const id = selectedIdRef.current;
    if (!id) return true;
    if (savingRef.current) return false;
    const snapshot = draftRef.current;
    const snapshotJson = JSON.stringify(snapshot);
    savingRef.current = true;
    setSaveState("saving");
    try {
      const payload: NotePayload = {
        title: snapshot.title.trim() || "Без названия",
        content: snapshot.content,
        type: snapshot.type,
        language: snapshot.language || "plaintext",
      };
      await updateNote(id, {
        payload,
        notebookId: snapshot.notebookId,
        tagNames: parseTags(snapshot.tags),
      });
      const changedDuringSave = JSON.stringify(draftRef.current) !== snapshotJson;
      setLastSavedAt(new Date().toISOString());
      if (changedDuringSave) {
        setSaveState("dirty");
        setSaveTick((tick) => tick + 1);
      } else {
        dirtyRef.current = false;
        setDirty(false);
        setSaveState("saved");
      }
      return true;
    } catch (error) {
      setSaveState("error");
      toast.error("Не удалось сохранить заметку", { description: errorMessage(error) });
      return false;
    } finally {
      savingRef.current = false;
    }
  }, [updateNote]);

  flushRef.current = flushSave;

  // Autosave with a short debounce after the last edit.
  React.useEffect(() => {
    if (!dirty || !selectedId) return;
    const timer = setTimeout(() => {
      void flushSave();
    }, 1100);
    return () => clearTimeout(timer);
  }, [draft, dirty, selectedId, saveTick, flushSave]);

  // Save pending edits when the tab is hidden or the editor loses focus.
  React.useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && dirtyRef.current) void flushRef.current();
    };
    window.addEventListener("visibilitychange", onVisibility);
    return () => window.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const selectNote = React.useCallback(
    async (id: string | null) => {
      if (id === selectedIdRef.current) return;
      const ok = await flushSave();
      if (!ok) return;
      if (id === null) {
        selectedIdRef.current = null;
        setSelectedId(null);
        setSaveState("idle");
        setDirty(false);
        dirtyRef.current = false;
        return;
      }
      const note = notesRef.current.find((entry) => entry.dto.id === id && !entry.dto.deletedAt);
      if (!note) return;
      const loaded = draftFromNote(note, tagNamesRef.current);
      selectedIdRef.current = id;
      setSelectedId(id);
      draftRef.current = loaded;
      setDraftState(loaded);
      dirtyRef.current = false;
      setDirty(false);
      setSaveState("saved");
      setLastSavedAt(note.dto.updatedAt);
      setViewTab("editor");
    },
    [flushSave],
  );

  // Open the note or notebook requested through the URL.
  React.useEffect(() => {
    const noteParam = searchParams.get("note");
    const notebookParam = searchParams.get("notebook");
    if (notebookParam && vault.notebooks.some((nb) => nb.dto.id === notebookParam)) {
      setNotebookFilter(notebookParam);
    }
    if (noteParam) void selectNote(noteParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const createNote = async () => {
    if (creating) return;
    const ok = await flushSave();
    if (!ok) return;
    setCreating(true);
    try {
      const notebookId =
        notebookFilter !== ALL && notebookFilter !== NO_NOTEBOOK && vault.notebooks.some((nb) => nb.dto.id === notebookFilter) ? notebookFilter : null;
      const payload: NotePayload = { title: "Новая заметка", content: "", type: "text", language: "plaintext" };
      const id = await vault.createNote(payload, notebookId, []);
      const loaded: Draft = { title: payload.title, content: "", type: "text", language: "plaintext", notebookId, tags: "" };
      selectedIdRef.current = id;
      setSelectedId(id);
      draftRef.current = loaded;
      setDraftState(loaded);
      dirtyRef.current = false;
      setDirty(false);
      setSaveState("saved");
      setLastSavedAt(new Date().toISOString());
      setViewTab("editor");
      if (search.trim()) setSearch("");
      if (typeFilter !== ALL) setTypeFilter(ALL);
      if (favoritesOnly) setFavoritesOnly(false);
      if (notebookFilter === NO_NOTEBOOK) setNotebookFilter(ALL);
      toast.success("Заметка создана", { description: "Изменения сохраняются автоматически и шифруются в браузере." });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const handleFavorite = async () => {
    if (!selectedId) return;
    try {
      await vault.toggleFavorite("note", selectedId);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handleCopy = async () => {
    const content = draftRef.current.content;
    if (!content) {
      toast.error("Заметка пуста");
      return;
    }
    const ok = await copySecret(content, {
      clearAfterMs: 60_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) toast.success("Текст заметки скопирован", { description: "Буфер обмена очистится через 60 секунд." });
    else toast.error("Не удалось скопировать");
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      await vault.trashNote(target.id);
      if (selectedIdRef.current === target.id) {
        selectedIdRef.current = null;
        setSelectedId(null);
        draftRef.current = EMPTY_DRAFT;
        setDraftState(EMPTY_DRAFT);
        dirtyRef.current = false;
        setDirty(false);
        setSaveState("idle");
      }
      toast.success("Заметка перемещена в корзину");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeNotes
      .filter((note) => {
        if (typeFilter !== ALL && note.payload.type !== typeFilter) return false;
        if (notebookFilter === NO_NOTEBOOK && note.dto.notebookId !== null) return false;
        if (notebookFilter !== ALL && notebookFilter !== NO_NOTEBOOK && note.dto.notebookId !== notebookFilter) return false;
        if (favoritesOnly && !vault.favorites.has(favoriteKey("note", note.dto.id))) return false;
        if (!q) return true;
        const tags = note.dto.tagIds.map((id) => tagNames.get(id) ?? "").join(" ");
        const notebookName = note.dto.notebookId ? notebookById.get(note.dto.notebookId)?.payload.name ?? "" : "";
        return [note.payload.title, note.payload.content, tags, notebookName, typeLabel(note.payload.type)].join(" ").toLowerCase().includes(q);
      })
      .sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt));
  }, [activeNotes, typeFilter, notebookFilter, favoritesOnly, search, vault.favorites, tagNames, notebookById]);

  const filtersActive = search.trim() !== "" || notebookFilter !== ALL || typeFilter !== ALL || favoritesOnly;
  const resetFilters = () => {
    setSearch("");
    setNotebookFilter(ALL);
    setTypeFilter(ALL);
    setFavoritesOnly(false);
  };

  const isFavorite = selectedId ? vault.favorites.has(favoriteKey("note", selectedId)) : false;
  const isCode = draft.type === "code" || draft.type === "config";

  const statusView = (() => {
    if (!selectedId) return { text: "Заметка не выбрана", icon: <FileText className="size-3.5" />, tone: "muted" as const };
    if (saveState === "saving") return { text: "Шифруем и сохраняем…", icon: <Loader2 className="size-3.5 animate-spin" />, tone: "primary" as const };
    if (saveState === "dirty") return { text: "Есть несохранённые изменения", icon: <Clock className="size-3.5" />, tone: "warning" as const };
    if (saveState === "error") return { text: "Ошибка сохранения — попробуйте ещё раз", icon: <AlertCircle className="size-3.5" />, tone: "destructive" as const };
    if (saveState === "saved")
      return { text: lastSavedAt ? `Сохранено в ${formatTime(lastSavedAt)}` : "Сохранено", icon: <Check className="size-3.5" />, tone: "success" as const };
    return { text: "Автосохранение включено", icon: <Check className="size-3.5" />, tone: "muted" as const };
  })();

  return (
    <div className="space-y-5 animate-rise">
      <PageHeader
        eyebrow="Заметки и блокноты"
        title="Заметки"
        description="Приватные тексты, код и инструкции шифруются в браузере. Автосохранение отправляет на сервер только шифротекст."
        actions={
          <>
            <Button variant="outline" onClick={() => router.push("/notebooks")}>
              <NotebookTabs /> Блокноты
            </Button>
            <Button onClick={() => void createNote()} disabled={creating}>
              {creating ? <Loader2 className="animate-spin" /> : <Plus />}
              Новая заметка
            </Button>
          </>
        }
      />

      {activeNotes.length === 0 && !selectedId ? (
        <EmptyState
          icon={<FileText className="size-5" />}
          title="Заметок пока нет"
          description="Создайте приватную заметку, фрагмент кода или инструкцию. Текст шифруется до отправки на сервер."
          action={
            <Button onClick={() => void createNote()} disabled={creating}>
              <Plus /> Создать заметку
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 sm:gap-4 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)]">
          {/* List panel */}
          <Card className={cn("flex flex-col overflow-hidden", selectedId && "hidden lg:flex")}>
            <CardContent className="space-y-2.5 border-b border-border/70 p-3.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Поиск по заметкам…"
                  className="pl-9"
                  aria-label="Поиск по заметкам"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select value={notebookFilter} onValueChange={setNotebookFilter}>
                  <SelectTrigger aria-label="Фильтр по блокноту">
                    <SelectValue placeholder="Блокнот" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Все блокноты</SelectItem>
                    <SelectItem value={NO_NOTEBOOK}>Без блокнота</SelectItem>
                    {vault.notebooks.map((notebook) => (
                      <SelectItem key={notebook.dto.id} value={notebook.dto.id}>
                        {notebook.payload.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger aria-label="Фильтр по типу">
                    <SelectValue placeholder="Тип" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Все типы</SelectItem>
                    {NOTE_TYPES.map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {filtersActive ? (
                    <>
                      Найдено <strong className="text-foreground">{filtered.length}</strong> из {activeNotes.length}
                    </>
                  ) : (
                    <>
                      {activeNotes.length} {pluralRu(activeNotes.length, "заметка", "заметки", "заметок")}
                    </>
                  )}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setFavoritesOnly((v) => !v)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold transition-colors",
                      favoritesOnly ? "border-warning/40 bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] text-warning" : "border-border hover:bg-secondary",
                    )}
                    aria-pressed={favoritesOnly}
                  >
                    <Star className={cn("size-3", favoritesOnly && "fill-current")} /> Избранные
                  </button>
                  {filtersActive ? (
                    <button type="button" onClick={resetFilters} className="rounded-full p-1 hover:bg-secondary" aria-label="Сбросить фильтры" title="Сбросить фильтры">
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            </CardContent>
            <div className="max-h-[calc(100dvh-300px)] min-h-[220px] overflow-y-auto sm:max-h-[calc(100dvh-320px)]">
              {filtered.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm font-semibold">Ничего не найдено</p>
                  <p className="mt-1 text-xs text-muted-foreground">Измените запрос или сбросьте фильтры.</p>
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {filtered.map((note) => {
                    const active = note.dto.id === selectedId;
                    const notebook = note.dto.notebookId ? notebookById.get(note.dto.notebookId) : undefined;
                    const fav = vault.favorites.has(favoriteKey("note", note.dto.id));
                    return (
                      <li key={note.dto.id}>
                        <button
                          type="button"
                          onClick={() => void selectNote(note.dto.id)}
                          className={cn(
                            "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors",
                            active ? "bg-secondary/70" : "hover:bg-muted/40",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                              active ? "bg-primary text-primary-foreground" : "bg-secondary text-primary",
                            )}
                          >
                            {note.payload.type === "code" || note.payload.type === "config" ? <Code className="size-4" /> : note.payload.type === "private" ? <Lock className="size-4" /> : <FileText className="size-4" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-bold">{note.payload.title || "Без названия"}</span>
                              {fav ? <Star className="size-3 shrink-0 fill-current text-warning" /> : null}
                            </span>
                            <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                              {note.payload.content.replace(/\s+/g, " ").trim().slice(0, 110) || "Пустая заметка"}
                            </span>
                            <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                              <span>{formatRelative(note.dto.updatedAt)}</span>
                              {notebook ? (
                                <>
                                  <span className="opacity-40">·</span>
                                  <span className="truncate font-semibold">{notebook.payload.name}</span>
                                </>
                              ) : null}
                              <span className="opacity-40">·</span>
                              <span>{typeLabel(note.payload.type)}</span>
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Card>

          {/* Editor panel */}
          <div className={cn(!selectedId && "hidden lg:block")}>
            {selectedId ? (
              <Card className="overflow-hidden">
                <div className="space-y-3 border-b border-border/70 px-4 pb-4 pt-4 sm:px-5">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      className="lg:hidden"
                      onClick={() => void selectNote(null)}
                      aria-label="Назад к списку заметок"
                    >
                      <ArrowLeft />
                    </Button>
                    <Input
                      value={draft.title}
                      onChange={(event) => applyPatch({ title: event.target.value.slice(0, 200) })}
                      onBlur={() => {
                        if (dirtyRef.current) void flushSave();
                      }}
                      placeholder="Название заметки"
                      className="h-10 flex-1 border-transparent bg-transparent px-2 text-lg font-extrabold shadow-none focus-visible:border-input focus-visible:bg-card"
                      aria-label="Название заметки"
                      maxLength={200}
                    />
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={() => void handleFavorite()}
                        aria-label={isFavorite ? "Убрать из избранного" : "В избранное"}
                        title={isFavorite ? "Убрать из избранного" : "В избранное"}
                        className={isFavorite ? "text-warning" : "text-muted-foreground"}
                      >
                        <Star className={cn(isFavorite && "fill-current")} />
                      </Button>
                      <Button variant="ghost" size="iconSm" onClick={() => void handleCopy()} aria-label="Копировать текст" title="Копировать текст (очистка через 60 с)">
                        <Copy />
                      </Button>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={() => setDeleteTarget({ id: selectedId, title: draft.title.trim() || "Без названия" })}
                        aria-label="В корзину"
                        title="В корзину"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                    <Select value={draft.type} onValueChange={(value) => applyPatch({ type: value as NoteType })}>
                      <SelectTrigger aria-label="Тип заметки">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {NOTE_TYPES.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={draft.language} onValueChange={(value) => applyPatch({ language: value })} disabled={!isCode}>
                      <SelectTrigger aria-label="Язык подсветки синтаксиса" title={isCode ? "Язык подсветки" : "Доступно для кода и конфигураций"}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {NOTE_LANGUAGES.map((language) => (
                          <SelectItem key={language.value} value={language.value}>
                            {language.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={draft.notebookId ?? NO_NOTEBOOK}
                      onValueChange={(value) => applyPatch({ notebookId: value === NO_NOTEBOOK ? null : value })}
                    >
                      <SelectTrigger aria-label="Блокнот">
                        <SelectValue placeholder="Без блокнота" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_NOTEBOOK}>Без блокнота</SelectItem>
                        {vault.notebooks.map((notebook) => (
                          <SelectItem key={notebook.dto.id} value={notebook.dto.id}>
                            {notebook.payload.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={draft.tags}
                      onChange={(event) => applyPatch({ tags: event.target.value.slice(0, 400) })}
                      onBlur={() => {
                        if (dirtyRef.current) void flushSave();
                      }}
                      placeholder="Теги через запятую"
                      aria-label="Теги заметки"
                    />
                  </div>

                  {draft.type === "private" ? (
                    <div className="flex items-center gap-2 rounded-lg bg-accent/50 px-3 py-2 text-xs text-accent-foreground">
                      <Lock className="size-3.5 shrink-0" /> Приватная заметка. Содержимое шифруется как и остальные заметки и не попадает в поисковые индексы сервера.
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center rounded-lg border border-border bg-muted/40 p-0.5">
                      <button
                        type="button"
                        onClick={() => setViewTab("editor")}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                          viewTab === "editor" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Pencil className="size-3.5" /> Редактор
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewTab("preview")}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                          viewTab === "preview" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Eye className="size-3.5" /> Просмотр
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 text-[11px] font-semibold",
                          statusView.tone === "primary" && "text-primary",
                          statusView.tone === "warning" && "text-warning",
                          statusView.tone === "destructive" && "text-destructive",
                          statusView.tone === "success" && "text-[var(--success)]",
                          statusView.tone === "muted" && "text-muted-foreground",
                        )}
                        role="status"
                      >
                        {statusView.icon} {statusView.text}
                      </span>
                      {dirty ? (
                        <Button variant="outline" size="sm" onClick={() => void flushSave()} disabled={saveState === "saving"}>
                          <Save /> Сохранить
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="p-4 sm:p-5">
                  {viewTab === "editor" ? (
                    <textarea
                      value={draft.content}
                      onChange={(event) => applyPatch({ content: event.target.value })}
                      onBlur={() => {
                        if (dirtyRef.current) void flushSave();
                      }}
                      placeholder={
                        isCode
                          ? "Вставьте фрагмент кода или конфигурации…"
                          : draft.type === "list"
                            ? "Список: каждый пункт с новой строки…"
                            : "Текст заметки…"
                      }
                      spellCheck={!isCode}
                      className={cn(
                        "min-h-[300px] w-full resize-y sm:min-h-[420px] rounded-xl border border-input bg-card/70 p-4 text-sm leading-relaxed text-foreground shadow-sm transition-colors placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                        isCode && "font-mono text-[13px]",
                      )}
                      aria-label="Содержимое заметки"
                    />
                  ) : (
                    <NotePreview content={draft.content} language={draft.language} isCode={isCode} />
                  )}
                  <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
                    Автосохранение через ~1 секунду после последнего изменения · содержимое шифруется XChaCha20-Poly1305 в браузере
                    {selectedNote ? ` · изменена ${formatRelative(selectedNote.dto.updatedAt)}` : ""}
                  </p>
                </div>
              </Card>
            ) : (
              <EmptyState
                icon={<FileText className="size-5" />}
                title="Выберите заметку"
                description="Откройте заметку слева или создайте новую. Каждая заметка расшифровывается только в этом браузере."
                action={
                  <Button variant="outline" onClick={() => void createNote()}>
                    <Plus /> Новая заметка
                  </Button>
                }
              />
            )}
          </div>
        </div>
      )}

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Переместить заметку в корзину?</AlertDialogTitle>
            <AlertDialogDescription>
              «{deleteTarget?.title}» можно будет восстановить из корзины. Несохранённые изменения будут потеряны.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              В корзину
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
