"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  KeyRound,
  LifeBuoy,
  Loader2,
  LockKeyhole,
  LogOut,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { InviteLinkDialog } from "@/components/admin/invite-link-dialog";
import { AdminRecoveryDialog } from "@/components/admin/recovery-dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type { AdminUserDTO } from "@/lib/types";
import { formatDateTime, formatRelative, pluralRu } from "@/lib/utils";

type PendingAction = { user: AdminUserDTO; kind: "access" | "block" | "unblock" | "revoke" | "delete" };

type InviteState = { inviteUrl: string; expiresAt: string; purpose: string };

function CreateUserDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (invite: InviteState) => void;
}) {
  const [username, setUsername] = React.useState("");
  const [adminPassword, setAdminPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setUsername("");
      setAdminPassword("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const clean = username.trim().toLowerCase();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(clean)) {
      setError("Имя пользователя: 3–32 символа, латинские буквы, цифры, точка, дефис или подчёркивание");
      return;
    }
    if (!adminPassword) {
      setError("Введите пароль администратора");
      return;
    }
    setBusy(true);
    try {
      const result = await apiFetch<{ user: { id: string; username: string }; inviteUrl: string; expiresAt: string }>("/api/admin/users", {
        body: { username: clean, adminPassword },
      });
      setAdminPassword("");
      onCreated({ inviteUrl: result.inviteUrl, expiresAt: result.expiresAt, purpose: "activate" });
      toast.success(`Пользователь ${result.user.username} создан`, { description: "Передайте одноразовую ссылку активации." });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : !busy && onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <UserPlus className="size-5" />
          </div>
          <DialogTitle>Создать пользователя</DialogTitle>
          <DialogDescription>
            Публичной регистрации нет. После создания вы получите одноразовую ссылку: пользователь сам установит пароль входа, мастер-пароль и создаст
            зашифрованное хранилище.
          </DialogDescription>
        </DialogHeader>
        <form id="create-user-form" onSubmit={submit} className="space-y-4 px-4 py-4 sm:px-6 sm:py-5" noValidate>
          <Field label="Имя пользователя" htmlFor="new-username" hint="латиница, 3–32 символа">
            <Input
              id="new-username"
              value={username}
              onChange={(event) => setUsername(event.target.value.slice(0, 32))}
              placeholder="например, ivan.petrov"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              maxLength={32}
              aria-invalid={Boolean(error)}
            />
          </Field>
          <Field label="Пароль администратора" htmlFor="new-admin-password" hint="Повторная проверка полномочий">
            <Input
              id="new-admin-password"
              type="password"
              value={adminPassword}
              onChange={(event) => setAdminPassword(event.target.value)}
              autoComplete="current-password"
              maxLength={256}
            />
          </Field>
          <div className="rounded-xl bg-accent/50 p-3.5 text-xs leading-relaxed text-accent-foreground">
            Имя пользователя не является секретом. Пароль входа и мастер-пароль задаёт сам пользователь на странице активации — администратор их не видит и
            не может задать.
          </div>
          {error ? (
            <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button type="submit" form="create-user-form" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />}
            {busy ? "Создаём…" : "Создать и получить ссылку"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function actionConfig(action: PendingAction): { title: string; description: React.ReactNode; confirmLabel: string; destructive: boolean } {
  const { user, kind } = action;
  switch (kind) {
    case "access":
      return user.status === "active"
        ? {
            title: `Сбросить пароль входа для ${user.username}?`,
            description: (
              <>
                Пользователь установит новый пароль входа по одноразовой ссылке. Все его активные сеансы будут завершены. Мастер-пароль, ключ восстановления и
                зашифрованные данные не изменятся — администратор по-прежнему не получит доступ к содержимому хранилища.
              </>
            ),
            confirmLabel: "Выдать ссылку сброса",
            destructive: false,
          }
        : {
            title: `Выдать новую ссылку активации для ${user.username}?`,
            description: <>Предыдущие ссылки активации станут недействительными. Новая ссылка действует 48 часов и показывается один раз.</>,
            confirmLabel: "Выдать ссылку активации",
            destructive: false,
          };
    case "block":
      return {
        title: `Заблокировать пользователя ${user.username}?`,
        description: (
          <>
            Пользователь не сможет входить в аккаунт, а все его активные сеансы будут немедленно завершены. Зашифрованные данные сохранятся и останутся
            недоступными для администратора.
          </>
        ),
        confirmLabel: "Заблокировать",
        destructive: true,
      };
    case "unblock":
      return {
        title: `Разблокировать пользователя ${user.username}?`,
        description: <>Пользователь снова сможет войти с паролем входа и разблокировать своё хранилище мастер-паролем.</>,
        confirmLabel: "Разблокировать",
        destructive: false,
      };
    case "revoke":
      return {
        title: `Отозвать все сеансы ${user.username}?`,
        description: <>Все активные сеансы пользователя будут завершены. Потребуется снова войти с паролем входа. Данные и мастер-пароль не изменятся.</>,
        confirmLabel: "Отозвать сеансы",
        destructive: false,
      };
    case "delete":
      return {
        title: `Удалить пользователя ${user.username} безвозвратно?`,
        description: (
          <>
            Аккаунт, сеансы, пассивные ключи, приглашения, зашифрованное хранилище, все записи, заметки, категории и история будут удалены из базы
            безвозвратно. Восстановить данные будет невозможно даже по резервной копии после её ротации. Действие нельзя отменить.
          </>
        ),
        confirmLabel: "Удалить пользователя",
        destructive: true,
      };
  }
}

export function AdminUsersClient({ currentUserId }: { currentUserId: string }) {
  const [users, setUsers] = React.useState<AdminUserDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [invite, setInvite] = React.useState<InviteState | null>(null);
  const [action, setAction] = React.useState<PendingAction | null>(null);
  const [recoveryUser, setRecoveryUser] = React.useState<AdminUserDTO | null>(null);

  const load = React.useCallback(async () => {
    try {
      const result = await apiFetch<{ users: AdminUserDTO[] }>("/api/admin/users");
      setUsers(result.users);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter((user) => user.username.toLowerCase().includes(q) || user.role.includes(q));
  }, [users, search]);

  const counts = React.useMemo(
    () => ({
      total: users.length,
      active: users.filter((user) => user.status === "active" && !user.banned).length,
      blocked: users.filter((user) => user.banned).length,
      pending: users.filter((user) => user.status === "pending" && !user.banned).length,
    }),
    [users],
  );

  const handleConfirm = async (adminPassword: string) => {
    if (!action) return;
    const { user, kind } = action;
    if (kind === "access") {
      const result = await apiFetch<{ inviteUrl: string; expiresAt: string; purpose: string }>(`/api/admin/users/${user.id}/access-link`, {
        body: { adminPassword },
      });
      setInvite({ inviteUrl: result.inviteUrl, expiresAt: result.expiresAt, purpose: result.purpose });
      toast.success(result.purpose === "reset" ? "Ссылка сброса пароля создана" : "Ссылка активации создана");
    } else if (kind === "block" || kind === "unblock") {
      await apiFetch(`/api/admin/users/${user.id}/block`, {
        body: { adminPassword, action: kind === "block" ? "block" : "unblock" },
      });
      toast.success(kind === "block" ? "Пользователь заблокирован" : "Пользователь разблокирован");
    } else if (kind === "revoke") {
      const result = await apiFetch<{ ok: true; revoked: number }>(`/api/admin/users/${user.id}/revoke-sessions`, {
        body: { adminPassword },
      });
      toast.success("Сеансы отозваны", { description: `Завершено сеансов: ${result.revoked}.` });
    } else if (kind === "delete") {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: "DELETE",
        body: { adminPassword },
      });
      toast.success("Пользователь удалён безвозвратно");
    }
    setAction(null);
    await load();
  };

  const renderUserActions = (user: AdminUserDTO) => {
    const isSelf = user.id === currentUserId;
    if (isSelf) return <span className="text-[11px] text-muted-foreground">—</span>;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label={`Действия для ${user.username}`}>
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>{user.username}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setRecoveryUser(user)}>
            <LifeBuoy /> Восстановление доступа
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setAction({ user, kind: "access" })}>
            <KeyRound /> {user.status === "active" ? "Сбросить пароль входа" : "Выдать ссылку активации"}
          </DropdownMenuItem>
          {user.banned ? (
            <DropdownMenuItem onClick={() => setAction({ user, kind: "unblock" })}>
              <Unlock /> Разблокировать
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => setAction({ user, kind: "block" })}>
              <LockKeyhole /> Заблокировать
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setAction({ user, kind: "revoke" })}>
            <LogOut /> Отозвать все сеансы
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setAction({ user, kind: "delete" })} className="text-destructive focus:text-destructive">
            <Trash2 /> Удалить пользователя
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const config = action ? actionConfig(action) : null;

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Пользователи"
        description="Создание аккаунтов, приглашения, блокировка, сброс пароля входа, восстановление доступа и отзыв сеансов. Администратор не видит паролей, ключей и содержимого хранилищ."
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw /> Обновить
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus /> Создать пользователя
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Всего", value: counts.total, icon: <Users className="size-4" /> },
          { label: "Активные", value: counts.active, icon: <ShieldCheck className="size-4" /> },
          { label: "Заблокированы", value: counts.blocked, icon: <LockKeyhole className="size-4" /> },
          { label: "Ожидают активации", value: counts.pending, icon: <UserPlus className="size-4" /> },
        ].map((item) => (
          <div key={item.label} className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)]">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">{item.icon}</span>
            <div>
              <p className="text-xl font-extrabold tabular-nums leading-none">{item.value}</p>
              <p className="mt-1 text-[11px] font-semibold text-muted-foreground">{item.label}</p>
            </div>
          </div>
        ))}
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск по имени пользователя…" className="pl-9" aria-label="Поиск пользователей" />
          </div>
          <p className="text-xs text-muted-foreground">
            Показано <strong className="text-foreground">{filtered.length}</strong> из {users.length} {pluralRu(users.length, "аккаунта", "аккаунтов", "аккаунтов")}. Действия
            над чувствительными операциями требуют повторного ввода пароля администратора.
          </p>
          {loading ? (
            <div className="space-y-2 pt-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <AlertTriangle className="size-6 text-destructive" />
              <p className="text-sm font-semibold">{loadError}</p>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Повторить
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Users className="size-5" />}
              title={users.length === 0 ? "Пользователей пока нет" : "Ничего не найдено"}
              description={users.length === 0 ? "Создайте первый аккаунт и передайте пользователю одноразовую ссылку активации." : "Измените поисковый запрос."}
              action={users.length === 0 ? <Button onClick={() => setCreateOpen(true)}><Plus /> Создать пользователя</Button> : undefined}
              className="border-0 bg-transparent"
            />
          ) : (
            <>
              <ul className="space-y-2.5 md:hidden">
                {filtered.map((user) => {
                  const isSelf = user.id === currentUserId;
                  return (
                    <li key={user.id} className="rounded-xl border border-border/70 bg-card p-3.5">
                      <div className="flex items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-extrabold text-primary">
                          {user.username.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                            <span className="truncate">{user.username}</span>
                            {isSelf ? <Badge variant="outline" className="px-1.5 py-0 text-[9px]">это вы</Badge> : null}
                          </p>
                          <p className="text-[11px] text-muted-foreground">{user.role === "admin" ? "Администратор" : "Пользователь"}</p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {user.banned ? (
                              <Badge variant="destructive">Заблокирован</Badge>
                            ) : user.status === "pending" ? (
                              <Badge variant="warning">Ожидает активации</Badge>
                            ) : (
                              <Badge variant="success">Активен</Badge>
                            )}
                            {user.activeRecovery ? (
                              <Badge variant="warning">
                                {user.activeRecovery === "confirmed" ? "Восстановление подтверждено" : "Восстановление ожидает"}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <div className="shrink-0">{renderUserActions(user)}</div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
                        <span>2FA: <strong className="text-foreground">{user.twoFactorEnabled ? "вкл." : "нет"}</strong></span>
                        <span>Сеансы: <strong className="text-foreground">{user.activeSessions}</strong></span>
                        <span>Passkeys: <strong className="text-foreground">{user.passkeyCount}</strong></span>
                        <span>Вход: <strong className="text-foreground">{user.lastLoginAt ? formatRelative(user.lastLoginAt) : "никогда"}</strong></span>
                        <span className="col-span-2">Создан: <strong className="text-foreground">{formatRelative(user.createdAt)}</strong></span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="hidden overflow-x-auto rounded-xl border border-border/70 md:block">
                <table className="w-full min-w-[900px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    <th className="px-4 py-3 font-bold">Пользователь</th>
                    <th className="px-4 py-3 font-bold">Статус</th>
                    <th className="px-4 py-3 font-bold">2FA</th>
                    <th className="px-4 py-3 font-bold">Сеансы</th>
                    <th className="px-4 py-3 font-bold">Passkeys</th>
                    <th className="px-4 py-3 font-bold">Последний вход</th>
                    <th className="px-4 py-3 font-bold">Создан</th>
                    <th className="w-12 px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filtered.map((user) => {
                    const isSelf = user.id === currentUserId;
                    return (
                      <tr key={user.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-extrabold text-primary">
                              {user.username.slice(0, 1).toUpperCase()}
                            </span>
                            <div>
                              <p className="flex items-center gap-1.5 font-bold">
                                {user.username}
                                {isSelf ? <Badge variant="outline" className="px-1.5 py-0 text-[9px]">это вы</Badge> : null}
                              </p>
                              <p className="text-[11px] text-muted-foreground">{user.role === "admin" ? "Администратор" : "Пользователь"}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {user.banned ? (
                            <Badge variant="destructive">Заблокирован</Badge>
                          ) : user.status === "pending" ? (
                            <Badge variant="warning">Ожидает активации</Badge>
                          ) : (
                            <Badge variant="success">Активен</Badge>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={user.twoFactorEnabled ? "success" : "outline"}>{user.twoFactorEnabled ? "Вкл." : "Нет"}</Badge>
                        </td>
                        <td className="px-4 py-3 tabular-nums">{user.activeSessions}</td>
                        <td className="px-4 py-3 tabular-nums">{user.passkeyCount}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDateTime(user.lastLoginAt)}>
                          {user.lastLoginAt ? formatRelative(user.lastLoginAt) : "Никогда"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDateTime(user.createdAt)}>
                          {formatRelative(user.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {renderUserActions(user)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <CreateUserDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setCreateOpen(false);
          setInvite(created);
          void load();
        }}
      />

      <ReauthDialog
        open={action !== null && config !== null}
        title={config?.title ?? ""}
        description={config?.description ?? ""}
        confirmLabel={config?.confirmLabel}
        destructive={config?.destructive}
        onClose={() => setAction(null)}
        onConfirm={handleConfirm}
      />

      <InviteLinkDialog
        open={invite !== null}
        inviteUrl={invite?.inviteUrl ?? ""}
        expiresAt={invite?.expiresAt ?? ""}
        purpose={invite?.purpose ?? "activate"}
        onClose={() => setInvite(null)}
      />

      <AdminRecoveryDialog
        user={recoveryUser}
        onClose={() => setRecoveryUser(null)}
        onChanged={() => {
          void load();
        }}
      />
    </div>
  );
}
