"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, LogOut, MonitorSmartphone, RefreshCw, Search, Smartphone } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type { AdminSessionDTO } from "@/lib/types";
import { describeUserAgent } from "@/lib/user-agent";
import { formatDateTime, formatRelative } from "@/lib/utils";

export default function AdminSessionsPage() {
  const [sessions, setSessions] = React.useState<AdminSessionDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [revokeTarget, setRevokeTarget] = React.useState<AdminSessionDTO | null>(null);

  const load = React.useCallback(async () => {
    try {
      const result = await apiFetch<{ sessions: AdminSessionDTO[] }>("/api/admin/sessions");
      setSessions(result.sessions);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((session) =>
      [session.username, session.ipAddress ?? "", session.userAgent ?? "", describeUserAgent(session.userAgent).title].join(" ").toLowerCase().includes(q),
    );
  }, [sessions, search]);

  const handleRevoke = async (adminPassword: string) => {
    if (!revokeTarget) return;
    await apiFetch(`/api/admin/sessions/${encodeURIComponent(revokeTarget.id)}`, {
      method: "DELETE",
      body: { adminPassword },
    });
    toast.success(`Сеанс пользователя ${revokeTarget.username} завершён`);
    setRevokeTarget(null);
    await load();
  };

  const uniqueUsers = new Set(sessions.map((session) => session.userId)).size;

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Активные сеансы"
        description="Все действующие сессии входа. Завершение сеанса не удаляет данные и не меняет мастер-пароль хранилища."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск по пользователю, IP или устройству…" className="pl-9" aria-label="Поиск сеансов" />
            </div>
            <p className="shrink-0 text-xs text-muted-foreground">
              Сеансов: <strong className="text-foreground">{sessions.length}</strong> · пользователей: <strong className="text-foreground">{uniqueUsers}</strong>
            </p>
          </div>

          {loading ? (
            <div className="space-y-2 pt-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <AlertTriangle className="size-6 text-destructive" />
              <p className="text-sm font-semibold">{error}</p>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Повторить
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<MonitorSmartphone className="size-5" />}
              title={sessions.length === 0 ? "Активных сеансов нет" : "Ничего не найдено"}
              description={sessions.length === 0 ? "Как только пользователи войдут в аккаунты, их сеансы появятся здесь." : "Измените поисковый запрос."}
              className="border-0 bg-transparent"
            />
          ) : (
            <>
              <ul className="space-y-2.5 md:hidden">
                {filtered.map((session) => {
                  const device = describeUserAgent(session.userAgent);
                  return (
                    <li key={session.id} className="rounded-xl border border-border/70 bg-card p-3.5">
                      <div className="flex items-start gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                          {device.mobile ? <Smartphone className="size-4" /> : <MonitorSmartphone className="size-4" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-bold">{session.username}</p>
                            {session.current || session.isCurrent ? <Badge variant="success">текущий</Badge> : null}
                          </div>
                          <p className="mt-0.5 text-xs font-semibold">{device.title}</p>
                          {session.userAgent ? (
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={session.userAgent}>
                              {session.userAgent}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
                        <span>IP: <strong className="font-mono text-foreground">{session.ipAddress ?? "—"}</strong></span>
                        <span>Создан: <strong className="text-foreground">{formatRelative(session.createdAt)}</strong></span>
                        <span className="col-span-2">Истекает: <strong className="text-foreground">{formatRelative(session.expiresAt)}</strong></span>
                      </div>
                      {session.current || session.isCurrent ? (
                        <p className="mt-2.5 text-[11px] text-muted-foreground">ваш сеанс</p>
                      ) : (
                        <Button variant="outline" size="sm" className="mt-2.5 w-full sm:w-auto" onClick={() => setRevokeTarget(session)}>
                          <LogOut /> Завершить
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="hidden overflow-x-auto rounded-xl border border-border/70 md:block">
                <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    <th className="px-4 py-3 font-bold">Пользователь</th>
                    <th className="px-4 py-3 font-bold">Устройство и браузер</th>
                    <th className="px-4 py-3 font-bold">IP-адрес</th>
                    <th className="px-4 py-3 font-bold">Создан</th>
                    <th className="px-4 py-3 font-bold">Истекает</th>
                    <th className="w-36 px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filtered.map((session) => {
                    const device = describeUserAgent(session.userAgent);
                    return (
                      <tr key={session.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-bold">{session.username}</span>
                            {session.current || session.isCurrent ? <Badge variant="success">текущий</Badge> : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                              {device.mobile ? <Smartphone className="size-4" /> : <MonitorSmartphone className="size-4" />}
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold">{device.title}</p>
                              {session.userAgent ? (
                                <p className="max-w-[280px] truncate text-[11px] text-muted-foreground" title={session.userAgent}>
                                  {session.userAgent}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">{session.ipAddress ?? "—"}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDateTime(session.createdAt)}>
                          {formatRelative(session.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDateTime(session.expiresAt)}>
                          {formatRelative(session.expiresAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {session.current || session.isCurrent ? (
                            <span className="text-[11px] text-muted-foreground">ваш сеанс</span>
                          ) : (
                            <Button variant="outline" size="sm" onClick={() => setRevokeTarget(session)}>
                              <LogOut /> Завершить
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
          <p className="text-[11px] text-muted-foreground">
            Завершение сеанса требует подтверждения паролем администратора. Текущий сеанс завершить через панель нельзя — используйте выход из аккаунта.
          </p>
        </CardContent>
      </Card>

      <ReauthDialog
        open={revokeTarget !== null}
        title={revokeTarget ? `Завершить сеанс ${revokeTarget.username}?` : ""}
        description={
          revokeTarget
            ? `Сеанс с IP ${revokeTarget.ipAddress ?? "—"} (${describeUserAgent(revokeTarget.userAgent).title}) будет завершён. Пользователю потребуется снова войти в аккаунт.`
            : ""
        }
        confirmLabel="Завершить сеанс"
        destructive
        onClose={() => setRevokeTarget(null)}
        onConfirm={handleRevoke}
      />
    </div>
  );
}
