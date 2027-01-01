"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  List,
  LockKeyhole,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useVault, favoriteKey, type CategoryEntity, type ItemEntity } from "@/components/vault/vault-provider";
import { CategoryIcon, hexWithAlpha } from "@/components/vault/category-icon";
import { ItemTypeIcon } from "@/components/vault/item-type-icon";
import { copySecret } from "@/lib/clipboard";
import { errorMessage } from "@/lib/client-api";
import {
  ITEM_TYPE_LIST,
  getItemLogin,
  getItemSearchText,
  getItemSecret,
  getItemSubtitle,
  getItemTypeIcon,
  getItemTypeLabel,
  getItemUrl,
} from "@/lib/items/registry";
import { cn, copyText, formatDate, formatRelative, safeExternalUrl } from "@/lib/utils";

const ALL = "__all__";
const NONE = "__none__";

type SortKey = "updated" | "created" | "title";

function categoryLabel(id: string | null, map: Map<string, CategoryEntity>): string {
  if (!id) return "";
  const parts: string[] = [];
  let current: string | null = id;
  let guard = 0;
  while (current && guard < 8) {
    const node: CategoryEntity | undefined = map.get(current);
    if (!node) break;
    parts.unshift(node.payload.name);
    current = node.dto.parentId;
    guard += 1;
  }
  return parts.join(" / ");
}

export function VaultClient() {
  const vault = useVault();
  const searchParams = useSearchParams();

  const [search, setSearch] = React.useState("");
  const [categoryFilter, setCategoryFilter] = React.useState<string>(ALL);
  const [tagFilter, setTagFilter] = React.useState<string>(ALL);
  const [typeFilter, setTypeFilter] = React.useState<string>(ALL);
  const [sort, setSort] = React.useState<SortKey>("updated");
  const [view, setView] = React.useState<"table" | "cards">("table");
  const [revealed, setRevealed] = React.useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = React.useState<{ id: string; title: string } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const hideTimers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());

  React.useEffect(() => {
    const saved = window.localStorage.getItem("aegis:vault-view");
    if (saved === "table" || saved === "cards") setView(saved);
    const tag = searchParams.get("tag");
    if (tag) setTagFilter(tag);
  }, [searchParams]);

  React.useEffect(() => {
    const timers = hideTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const changeView = (next: "table" | "cards") => {
    setView(next);
    window.localStorage.setItem("aegis:vault-view", next);
  };

  const categoryById = React.useMemo(() => new Map(vault.categories.map((c) => [c.dto.id, c])), [vault.categories]);
  const tagById = React.useMemo(() => new Map(vault.tags.map((t) => [t.dto.id, t])), [vault.tags]);

  const activeItems = React.useMemo(() => vault.items.filter((item) => !item.dto.deletedAt), [vault.items]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = activeItems.filter((item) => {
      if (categoryFilter === NONE && item.dto.categoryId !== null) return false;
      if (categoryFilter !== ALL && categoryFilter !== NONE && item.dto.categoryId !== categoryFilter) return false;
      if (tagFilter !== ALL && !item.dto.tagIds.includes(tagFilter)) return false;
      if (typeFilter !== ALL && item.payload.type !== typeFilter) return false;
      if (!q) return true;
      const cat = item.dto.categoryId ? categoryLabel(item.dto.categoryId, categoryById) : "";
      const tags = item.dto.tagIds.map((id) => tagById.get(id)?.payload.name ?? "").join(" ");
      const haystack = [getItemSearchText(item.payload), cat, tags].join(" ").toLowerCase();
      return haystack.includes(q);
    });
    return list.sort((a, b) => {
      if (sort === "title") return (a.payload.title || "").localeCompare(b.payload.title || "", "ru");
      if (sort === "created") return b.dto.createdAt.localeCompare(a.dto.createdAt);
      return b.dto.updatedAt.localeCompare(a.dto.updatedAt);
    });
  }, [activeItems, categoryById, tagById, search, categoryFilter, tagFilter, typeFilter, sort]);

  const hasFilters = search.trim() !== "" || categoryFilter !== ALL || tagFilter !== ALL || typeFilter !== ALL;
  const resetFilters = () => {
    setSearch("");
    setCategoryFilter(ALL);
    setTagFilter(ALL);
    setTypeFilter(ALL);
  };

  const toggleReveal = (id: string) => {
    const existing = hideTimers.current.get(id);
    if (existing) {
      clearTimeout(existing);
      hideTimers.current.delete(id);
    }
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        hideTimers.current.set(
          id,
          setTimeout(() => {
            hideTimers.current.delete(id);
            setRevealed((current) => {
              const updated = new Set(current);
              updated.delete(id);
              return updated;
            });
          }, 20_000),
        );
      }
      return next;
    });
  };

    const handleCopyLogin = async (item: ItemEntity) => {
    const login = getItemLogin(item.payload);
    if (!login) {
      toast.error("В записи нет логина");
      return;
    }
    if (await copyText(login)) toast.success("Логин скопирован");
    else toast.error("Не удалось скопировать");
  };

  const handleCopyPassword = async (item: ItemEntity) => {
    const secret = getItemSecret(item.payload);
    if (!secret) {
      toast.error("В записи нет секрета");
      return;
    }
    const ok = await copySecret(secret, {
      clearAfterMs: 30_000,
      onCleared: (cleared) =>
        toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) toast.success("Секрет скопирован", { description: "Буфер обмена очистится через 30 секунд." });
    else toast.error("Не удалось скопировать");
  };

  const handleOpenUrl = (item: ItemEntity) => {
    const url = safeExternalUrl(getItemUrl(item.payload));
    if (!url) {
      toast.error("В записи нет корректного URL");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleFavorite = async (item: ItemEntity) => {
    try {
      await vault.toggleFavorite("item", item.dto.id);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handleDuplicate = async (item: ItemEntity) => {
    if (busyId) return;
    setBusyId(item.dto.id);
    try {
      await vault.duplicateItem(item.dto.id);
      toast.success("Создана копия записи");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await vault.trashItem(deleteTarget.id);
      toast.success("Запись перемещена в корзину");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const passwordDisplay = (item: ItemEntity) => {
    const secret = getItemSecret(item.payload);
    if (!secret) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="inline-flex items-center gap-2">
        <span className={cn("max-w-[180px] truncate font-mono text-[13px]", revealed.has(item.dto.id) ? "text-foreground" : "secret-mask text-muted-foreground")}>
          {revealed.has(item.dto.id) ? secret : "••••••••••••"}
        </span>
        <button
          type="button"
          onClick={() => toggleReveal(item.dto.id)}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={revealed.has(item.dto.id) ? "Скрыть пароль" : "Показать пароль"}
          title={revealed.has(item.dto.id) ? "Скрыть (автоскрытие через 20 с)" : "Показать пароль"}
        >
          {revealed.has(item.dto.id) ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </span>
    );
  };

  return (
    <div className="space-y-5 animate-rise">
      <PageHeader
        eyebrow="Password Vault"
        title="Хранилище"
        description="Логины, пароли, API-ключи и конфигурации. Поиск и фильтрация работают локально по расшифрованным данным."
        actions={
          <>
            <div className="hidden items-center rounded-lg border border-border bg-card p-0.5 shadow-sm sm:flex">
              <button
                type="button"
                onClick={() => changeView("table")}
                className={cn("rounded-md p-2 transition-colors", view === "table" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
                aria-label="Табличный вид"
                title="Таблица"
              >
                <List className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => changeView("cards")}
                className={cn("rounded-md p-2 transition-colors", view === "cards" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
                aria-label="Карточный вид"
                title="Карточки"
              >
                <LayoutGrid className="size-4" />
              </button>
            </div>
            <Button onClick={() => vault.openItemDialog(null)}>
              <Plus /> Добавить запись
            </Button>
          </>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Поиск по названию, сайту, логину, тегу…"
                className="pl-9"
                aria-label="Поиск по хранилищу"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
                  aria-label="Очистить поиск"
                >
                  <X className="size-4" />
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:w-auto">
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="lg:w-[170px]" aria-label="Фильтр по типу">
                  <SelectValue placeholder="Тип" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Все типы</SelectItem>
                  {ITEM_TYPE_LIST.map((entry) => (
                    <SelectItem key={entry.type} value={entry.type}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="lg:w-[180px]" aria-label="Фильтр по категории">
                  <SelectValue placeholder="Категория" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Все категории</SelectItem>
                  <SelectItem value={NONE}>Без категории</SelectItem>
                  {vault.categories.map((category) => (
                    <SelectItem key={category.dto.id} value={category.dto.id}>
                      {categoryLabel(category.dto.id, categoryById)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger className="lg:w-[150px]" aria-label="Фильтр по тегу">
                  <SelectValue placeholder="Тег" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Все теги</SelectItem>
                  {vault.tags.map((tag) => (
                    <SelectItem key={tag.dto.id} value={tag.dto.id}>
                      #{tag.payload.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(value) => setSort(value as SortKey)}>
                <SelectTrigger className="col-span-2 sm:col-span-2 lg:w-[165px]" aria-label="Сортировка">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="updated">Сначала изменённые</SelectItem>
                  <SelectItem value="created">Сначала новые</SelectItem>
                  <SelectItem value="title">По названию</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {hasFilters ? (
                <>
                  Найдено <strong className="font-bold text-foreground">{filtered.length}</strong> из {activeItems.length}
                </>
              ) : (
                <>
                  Всего записей: <strong className="font-bold text-foreground">{activeItems.length}</strong>
                </>
              )}
            </span>
            {hasFilters ? (
              <button type="button" onClick={resetFilters} className="font-semibold text-primary underline-offset-4 hover:underline">
                Сбросить фильтры
              </button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {activeItems.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="size-5" />}
          title="В хранилище пока нет записей"
          description="Добавьте первый логин и пароль. Всё шифруется в браузере — сервер получит только шифротекст."
          action={
            <Button onClick={() => vault.openItemDialog(null)}>
              <Plus /> Добавить запись
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="size-5" />}
          title="Ничего не найдено"
          description="Попробуйте изменить запрос или сбросить фильтры."
          action={
            <Button variant="outline" onClick={resetFilters}>
              <X /> Сбросить фильтры
            </Button>
          }
        />
      ) : (
        <>
          {view === "table" ? (
            <Card className="hidden overflow-hidden sm:block">
              <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  <th className="px-5 py-3 font-bold">Запись</th>
                  <th className="px-4 py-3 font-bold">Логин</th>
                  <th className="px-4 py-3 font-bold">Пароль</th>
                  <th className="px-4 py-3 font-bold">Категория</th>
                  <th className="px-4 py-3 font-bold">Изменено</th>
                  <th className="w-12 px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filtered.map((item) => {
                  const category = item.dto.categoryId ? categoryById.get(item.dto.categoryId) : undefined;
                  const isFavorite = vault.favorites.has(favoriteKey("item", item.dto.id));
                  const login = getItemLogin(item.payload);
                  const secret = getItemSecret(item.payload);
                  const url = getItemUrl(item.payload);
                  return (
                    <tr key={item.dto.id} className="group transition-colors hover:bg-muted/35">
                      <td className="px-5 py-3">
                        <button type="button" onClick={() => vault.openItemDialog(item.dto.id)} className="flex min-w-0 items-center gap-3 text-left">
                          <span
                            className="flex size-9 shrink-0 items-center justify-center rounded-xl border"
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
                            {category ? <CategoryIcon name={category.payload.icon} className="size-4" /> : <ItemTypeIcon icon={getItemTypeIcon(item.payload.type)} className="size-4" />}
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5">
                              <span className="max-w-[260px] truncate font-bold">{item.payload.title || "Без названия"}</span>
                              {isFavorite ? <Star className="size-3.5 shrink-0 fill-current text-warning" /> : null}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="max-w-[220px] truncate">{getItemTypeLabel(item.payload.type)} · {getItemSubtitle(item.payload)}</span>
                              {item.dto.tagIds.slice(0, 2).map((tagId) => (
                                <span key={tagId} className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-secondary-foreground">
                                  #{tagById.get(tagId)?.payload.name ?? "тег"}
                                </span>
                              ))}
                              {item.dto.tagIds.length > 2 ? <span className="text-[10px]">+{item.dto.tagIds.length - 2}</span> : null}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="max-w-[170px] truncate">{login || <span className="text-muted-foreground">—</span>}</span>
                          {login ? (
                            <button
                              type="button"
                              onClick={() => void handleCopyLogin(item)}
                              className="rounded-md p-1 text-muted-foreground opacity-100 transition-all hover:bg-secondary hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                              aria-label="Копировать логин"
                            >
                              <Copy className="size-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          {passwordDisplay(item)}
                          {secret ? (
                            <button
                              type="button"
                              onClick={() => void handleCopyPassword(item)}
                              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                              aria-label="Копировать пароль"
                              title="Копировать пароль (очистка через 30 с)"
                            >
                              <Copy className="size-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {category ? (
                          <Badge variant="secondary" className="max-w-[160px] truncate normal-case tracking-normal">
                            {category.payload.name}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDate(item.dto.updatedAt)}>
                        {formatRelative(item.dto.updatedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            onClick={() => void handleFavorite(item)}
                            className={cn(
                              "rounded-md p-1.5 transition-colors hover:bg-secondary",
                              isFavorite ? "text-warning" : "text-muted-foreground hover:text-foreground",
                            )}
                            aria-label={isFavorite ? "Убрать из избранного" : "В избранное"}
                            title={isFavorite ? "Убрать из избранного" : "В избранное"}
                          >
                            <Star className={cn("size-4", isFavorite && "fill-current")} />
                          </button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button type="button" className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Действия с записью">
                                <MoreHorizontal className="size-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                              <DropdownMenuItem onClick={() => vault.openItemDialog(item.dto.id)}>
                                <Pencil /> Открыть и изменить
                              </DropdownMenuItem>
                              {url ? (
                                <DropdownMenuItem onClick={() => handleOpenUrl(item)}>
                                  <ExternalLink /> Открыть ссылку
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem onClick={() => void handleDuplicate(item)} disabled={busyId === item.dto.id}>
                                <Copy /> Дублировать
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => setDeleteTarget({ id: item.dto.id, title: item.payload.title || "Без названия" })}
                                className="text-destructive focus:text-destructive"
                              >
                                <Trash2 /> В корзину
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
              </div>
            </Card>
          ) : null}
          <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3", view === "table" && "sm:hidden")}>
          {filtered.map((item) => {
            const category = item.dto.categoryId ? categoryById.get(item.dto.categoryId) : undefined;
            const isFavorite = vault.favorites.has(favoriteKey("item", item.dto.id));
            const login = getItemLogin(item.payload);
            const secret = getItemSecret(item.payload);
            const url = getItemUrl(item.payload);
            return (
              <Card key={item.dto.id} className="group flex flex-col transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)]">
                <CardContent className="flex flex-1 flex-col gap-3 p-4 sm:gap-3.5 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span
                      className="flex size-11 shrink-0 items-center justify-center rounded-2xl border"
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
                      {category ? <CategoryIcon name={category.payload.icon} className="size-5" /> : <ItemTypeIcon icon={getItemTypeIcon(item.payload.type)} className="size-5" />}
                    </span>
                    <button type="button" onClick={() => vault.openItemDialog(item.dto.id)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate font-bold">{item.payload.title || "Без названия"}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{getItemTypeLabel(item.payload.type)} · {getItemSubtitle(item.payload)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleFavorite(item)}
                      className={cn(
                        "rounded-lg p-1.5 transition-colors hover:bg-secondary",
                        isFavorite ? "text-warning" : "text-muted-foreground hover:text-foreground",
                      )}
                      aria-label={isFavorite ? "Убрать из избранного" : "В избранное"}
                    >
                      <Star className={cn("size-4", isFavorite && "fill-current")} />
                    </button>
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-border/70 bg-muted/30 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Логин </span>
                        <span className="font-medium">{login || "—"}</span>
                      </span>
                      {login ? (
                        <button
                          type="button"
                          onClick={() => void handleCopyLogin(item)}
                          className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"
                          aria-label="Копировать логин"
                        >
                          <Copy className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Пароль </span>
                        {passwordDisplay(item)}
                      </span>
                      {secret ? (
                        <button
                          type="button"
                          onClick={() => void handleCopyPassword(item)}
                          className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"
                          aria-label="Копировать пароль"
                          title="Копировать пароль (очистка через 30 с)"
                        >
                          <LockKeyhole className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {category ? (
                      <Badge variant="secondary" className="normal-case tracking-normal">
                        {category.payload.name}
                      </Badge>
                    ) : null}
                    {item.dto.tagIds.slice(0, 3).map((tagId) => (
                      <Badge key={tagId} variant="outline" className="normal-case tracking-normal">
                        #{tagById.get(tagId)?.payload.name ?? "тег"}
                      </Badge>
                    ))}
                  </div>

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/70 pt-3">
                    <span className="text-[11px] text-muted-foreground">{formatRelative(item.dto.updatedAt)}</span>
                    <div className="flex items-center gap-1">
                      {url ? (
                        <Button variant="ghost" size="iconSm" onClick={() => handleOpenUrl(item)} aria-label="Открыть ссылку" title="Открыть ссылку">
                          <ExternalLink />
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="iconSm" onClick={() => void handleDuplicate(item)} disabled={busyId === item.dto.id} aria-label="Дублировать" title="Дублировать">
                        <Copy />
                      </Button>
                      <Button variant="ghost" size="iconSm" onClick={() => vault.openItemDialog(item.dto.id)} aria-label="Изменить" title="Изменить">
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={() => setDeleteTarget({ id: item.dto.id, title: item.payload.title || "Без названия" })}
                        aria-label="В корзину"
                        title="В корзину"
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
        </>
      )}

      <p className="px-2 text-center text-[11px] leading-relaxed text-muted-foreground">
        Пароли показываются на 20 секунд и скрываются автоматически. При копировании буфер обмена очищается через 30 секунд, если браузер разрешает чтение.
      </p>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Переместить запись в корзину?</AlertDialogTitle>
            <AlertDialogDescription>
              «{deleteTarget?.title}» будет доступна в корзине для восстановления. Шифротекст сохранится, пока вы окончательно не удалите запись.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              В корзину
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
