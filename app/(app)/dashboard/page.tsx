"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowRight,
  Copy,
  FileText,
  FolderClosed,
  KeyRound,
  Layers,
  LockKeyhole,
  Plus,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Wand2,
} from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useVault, favoriteKey } from "@/components/vault/vault-provider";
import { CategoryIcon, hexWithAlpha } from "@/components/vault/category-icon";
import { copySecret } from "@/lib/clipboard";
import { getItemLogin, getItemSecret, getItemTypeLabel } from "@/lib/items/registry";
import { formatRelative, copyText, pluralRu } from "@/lib/utils";

function StatCard({
  label,
  value,
  hint,
  icon,
  href,
}: {
  label: string;
  value: number;
  hint: string;
  icon: React.ReactNode;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)] transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)] sm:p-5"
    >
      <div className="flex items-start justify-between">
        <div className="flex size-9 items-center justify-center rounded-xl bg-secondary text-primary sm:size-10">{icon}</div>
        <ArrowRight className="size-4 -translate-x-1 text-muted-foreground/50 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
      </div>
      <p className="mt-3 text-2xl font-extrabold tabular-nums tracking-tight sm:mt-4 sm:text-3xl">{value}</p>
      <p className="mt-0.5 text-sm font-bold">{label}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </Link>
  );
}

export default function DashboardPage() {
  const vault = useVault();
  const router = useRouter();

  const activeItems = React.useMemo(() => vault.items.filter((item) => !item.dto.deletedAt), [vault.items]);
  const activeNotes = React.useMemo(() => vault.notes.filter((note) => !note.dto.deletedAt), [vault.notes]);
  const trashedCount = vault.items.length + vault.notes.length - activeItems.length - activeNotes.length;

  const categoryById = React.useMemo(() => new Map(vault.categories.map((c) => [c.dto.id, c])), [vault.categories]);
  const notebookById = React.useMemo(() => new Map(vault.notebooks.map((n) => [n.dto.id, n])), [vault.notebooks]);

  const recentItems = React.useMemo(
    () => [...activeItems].sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt)).slice(0, 5),
    [activeItems],
  );
  const recentNotes = React.useMemo(
    () => [...activeNotes].sort((a, b) => b.dto.updatedAt.localeCompare(a.dto.updatedAt)).slice(0, 4),
    [activeNotes],
  );

  const copyLogin = async (value: string) => {
    if (!value) {
      toast.error("В записи нет логина");
      return;
    }
    if (await copyText(value)) toast.success("Логин скопирован");
  };

  const copyPassword = async (value: string) => {
    if (!value) {
      toast.error("В записи нет пароля");
      return;
    }
    const ok = await copySecret(value, {
      clearAfterMs: 30_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) toast.success("Пароль скопирован", { description: "Буфер обмена очистится через 30 секунд." });
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Обзор"
        title={`Здравствуйте, ${vault.user.username}`}
        description="Всё, что вы сохраняете, шифруется в этом браузере. Здесь — краткая сводка хранилища и быстрые действия."
        actions={
          <>
            <Button variant="outline" onClick={() => router.push("/generator")}>
              <Wand2 /> Генератор
            </Button>
            <Button onClick={() => vault.openItemDialog(null)}>
              <Plus /> Добавить запись
            </Button>
          </>
        }
      />

      {vault.decryptionFailures > 0 ? (
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p>
            {vault.decryptionFailures} {pluralRu(vault.decryptionFailures, "запись", "записи", "записей")} не удалось расшифровать. Возможно, данные повреждены или
            ключ хранилища не совпадает. Остальные данные доступны.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Записи" value={activeItems.length} hint="пароли, ключи и конфиги" icon={<KeyRound className="size-5" />} href="/vault" />
        <StatCard label="Заметки" value={activeNotes.length} hint="тексты, код и инструкции" icon={<FileText className="size-5" />} href="/notes" />
        <StatCard label="Категории" value={vault.categories.length} hint="папки хранилища" icon={<FolderClosed className="size-5" />} href="/categories" />
        <StatCard label="Избранное" value={vault.favorites.size} hint="быстрый доступ" icon={<Star className="size-5" />} href="/favorites" />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3 pb-2">
              <div>
                <CardTitle>Недавние записи</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">Последние изменённые пароли и ключи</p>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/vault">
                  Все записи <ArrowRight />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="pt-2">
              {recentItems.length === 0 ? (
                <EmptyState
                  icon={<KeyRound className="size-5" />}
                  title="Хранилище пока пусто"
                  description="Добавьте первую запись: логин и пароль будут зашифрованы до отправки на сервер."
                  action={
                    <Button onClick={() => vault.openItemDialog(null)}>
                      <Plus /> Добавить запись
                    </Button>
                  }
                  className="border-0 bg-transparent py-8"
                />
              ) : (
                <ul className="divide-y divide-border/70">
                  {recentItems.map((item) => {
                    const category = item.dto.categoryId ? categoryById.get(item.dto.categoryId) : undefined;
                    const isFavorite = vault.favorites.has(favoriteKey("item", item.dto.id));
                    return (
                      <li key={item.dto.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-0">
                        <button
                          type="button"
                          onClick={() => vault.openItemDialog(item.dto.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <span
                            className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
                            style={
                              category
                                ? {
                                    backgroundColor: hexWithAlpha(category.payload.color, "1a"),
                                    color: category.payload.color,
                                    borderColor: hexWithAlpha(category.payload.color, "33"),
                                  }
                                : undefined
                            }
                          >
                            <CategoryIcon name={category?.payload.icon ?? "key"} className="size-[18px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-bold">{item.payload.title || "Без названия"}</span>
                              {isFavorite ? <Star className="size-3.5 shrink-0 fill-current text-warning" /> : null}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                              {getItemLogin(item.payload) || getItemTypeLabel(item.payload.type)}
                              {category ? (
                                <>
                                  <span className="opacity-50">·</span> {category.payload.name}
                                </>
                              ) : null}
                            </span>
                          </span>
                        </button>
                        <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:block">{formatRelative(item.dto.updatedAt)}</span>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="iconSm"
                            title="Копировать логин"
                            aria-label={`Копировать логин ${item.payload.title}`}
                            onClick={() => void copyLogin(getItemLogin(item.payload))}
                          >
                            <Copy />
                          </Button>
                          <Button
                            variant="ghost"
                            size="iconSm"
                            title="Копировать пароль"
                            aria-label={`Копировать пароль ${item.payload.title}`}
                            onClick={() => void copyPassword(getItemSecret(item.payload))}
                          >
                            <LockKeyhole />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3 pb-2">
              <div>
                <CardTitle>Последние заметки</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">Зашифрованные тексты, код и инструкции</p>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/notes">
                  Все заметки <ArrowRight />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="pt-2">
              {recentNotes.length === 0 ? (
                <EmptyState
                  icon={<FileText className="size-5" />}
                  title="Заметок пока нет"
                  description="Создайте приватную заметку, фрагмент кода или инструкцию — содержимое шифруется локально."
                  action={
                    <Button variant="outline" onClick={() => router.push("/notes")}>
                      <Plus /> Перейти к заметкам
                    </Button>
                  }
                  className="border-0 bg-transparent py-8"
                />
              ) : (
                <ul className="divide-y divide-border/70">
                  {recentNotes.map((note) => {
                    const notebook = note.dto.notebookId ? notebookById.get(note.dto.notebookId) : undefined;
                    return (
                      <li key={note.dto.id}>
                        <Link href={`/notes?note=${note.dto.id}`} className="flex items-center gap-3 py-3 first:pt-1 last:pb-0">
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                            <FileText className="size-[18px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold">{note.payload.title || "Без названия"}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {note.payload.content.trim().slice(0, 90) || "Пустая заметка"}
                            </span>
                          </span>
                          <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:block">{formatRelative(note.dto.updatedAt)}</span>
                          {notebook ? <Badge variant="secondary" className="hidden shrink-0 md:inline-flex">{notebook.payload.name}</Badge> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="overflow-hidden">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-primary" />
                <CardTitle>Безопасность аккаунта</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 pt-0">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                <div>
                  <p className="text-sm font-semibold">Двухфакторная аутентификация</p>
                  <p className="text-xs text-muted-foreground">TOTP-код из приложения при входе</p>
                </div>
                <Badge variant={vault.user.twoFactorEnabled ? "success" : "warning"}>
                  {vault.user.twoFactorEnabled ? "Включена" : "Выключена"}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                <div>
                  <p className="text-sm font-semibold">Автоблокировка хранилища</p>
                  <p className="text-xs text-muted-foreground">После бездействия в этом браузере</p>
                </div>
                <Badge variant="secondary">{vault.autoLockMinutes} мин</Badge>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
                <div>
                  <p className="text-sm font-semibold">Корзина</p>
                  <p className="text-xs text-muted-foreground">Удалённые записи можно восстановить</p>
                </div>
                <Badge variant="outline">{trashedCount}</Badge>
              </div>
              {!vault.user.twoFactorEnabled ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] p-3 text-xs leading-relaxed">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                  <p>Включите 2FA или passkey, чтобы защитить вход паролем входа.</p>
                </div>
              ) : null}
              <Button variant="outline" className="w-full" asChild>
                <Link href="/security">
                  Настроить защиту <ArrowRight />
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card className="relative overflow-hidden bg-sidebar text-sidebar-foreground">
            <div className="bg-sidebar-dots pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
            <div className="pointer-events-none absolute -right-10 -top-12 size-40 rounded-full bg-sidebar-primary/15 blur-2xl" aria-hidden="true" />
            <CardContent className="relative space-y-4 p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-sidebar-primary">
                <Sparkles className="size-4" /> Zero-knowledge
              </div>
              <p className="text-lg font-extrabold leading-snug tracking-tight">Сервер не знает, что внутри вашего хранилища</p>
              <p className="text-xs leading-relaxed text-sidebar-foreground/65">
                Мастер-пароль превращается в ключ через Argon2id прямо в браузере. Каждая запись шифруется XChaCha20-Poly1305 с уникальным nonce и привязкой к
                владельцу.
              </p>
              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                {[
                  { icon: <LockKeyhole className="size-4" />, label: "Argon2id" },
                  { icon: <Layers className="size-4" />, label: "XChaCha20" },
                  { icon: <Trash2 className="size-4" />, label: "Корзина" },
                ].map((chip) => (
                  <div key={chip.label} className="rounded-xl border border-sidebar-border bg-sidebar-accent/50 px-2 py-2.5">
                    <span className="mx-auto mb-1 flex w-fit text-sidebar-primary">{chip.icon}</span>
                    <span className="block truncate font-mono text-[10px] font-semibold text-sidebar-foreground/80">{chip.label}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Быстрые действия</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2 pt-0">
              <Button variant="outline" className="h-auto flex-col gap-2 py-4" onClick={() => vault.openItemDialog(null)}>
                <Plus className="!size-5" /> <span>Новая запись</span>
              </Button>
              <Button variant="outline" className="h-auto flex-col gap-2 py-4" onClick={() => router.push("/notes")}>
                <FileText className="!size-5" /> <span>Новая заметка</span>
              </Button>
              <Button variant="outline" className="h-auto flex-col gap-2 py-4" onClick={() => router.push("/categories")}>
                <FolderClosed className="!size-5" /> <span>Категории</span>
              </Button>
              <Button variant="outline" className="h-auto flex-col gap-2 py-4" onClick={() => router.push("/trash")}>
                <Trash2 className="!size-5" /> <span>Корзина</span>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
