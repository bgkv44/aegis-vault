"use client";

import * as React from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, ListChecks, RefreshCw, Search, ShieldAlert, X } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { AUDIT_ACTIONS, auditLabel, auditTone, eventLabel, severityTone } from "@/components/admin/audit-label";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type { AdminUserDTO, AuditLogDTO, SecurityEventDTO } from "@/lib/types";
import { formatDateTime, formatRelative } from "@/lib/utils";

const ALL = "__all__";
const PAGE_SIZE = 30;

function metadataSummary(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata ?? {});
  if (entries.length === 0) return "—";
  return entries
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return `${key}: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
    })
    .join(" · ");
}

export default function AdminAuditPage() {
  const [logs, setLogs] = React.useState<AuditLogDTO[]>([]);
  const [events, setEvents] = React.useState<SecurityEventDTO[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [actionFilter, setActionFilter] = React.useState(ALL);
  const [userFilter, setUserFilter] = React.useState(ALL);
  const [users, setUsers] = React.useState<AdminUserDTO[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    apiFetch<{ users: AdminUserDTO[] }>("/api/admin/users")
      .then((result) => setUsers(result.users))
      .catch(() => {
        // Filter list is optional; the log still loads without it.
      });
  }, []);

  const load = React.useCallback(
    async (targetPage: number, action: string, userId: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(targetPage), pageSize: String(PAGE_SIZE) });
        if (action !== ALL) params.set("action", action);
        if (userId !== ALL) params.set("userId", userId);
        const result = await apiFetch<{ logs: AuditLogDTO[]; total: number; page: number; pageSize: number; events: SecurityEventDTO[] }>(
          `/api/admin/audit?${params.toString()}`,
        );
        setLogs(result.logs);
        setTotal(result.total);
        setPage(result.page);
        if (result.page === 1) setEvents(result.events);
        setError(null);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    void load(page, actionFilter, userFilter);
  }, [load, page, actionFilter, userFilter]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtersActive = actionFilter !== ALL || userFilter !== ALL;

  const resetFilters = () => {
    setActionFilter(ALL);
    setUserFilter(ALL);
    setPage(1);
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Журнал событий"
        description="Аудит действий пользователей и администраторов, а также события безопасности. Пароли, мастер-пароли, ключи и содержимое хранилищ в журнал не записываются."
        actions={
          <Button variant="outline" onClick={() => void load(page, actionFilter, userFilter)} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
            <Select
              value={actionFilter}
              onValueChange={(value) => {
                setActionFilter(value);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Фильтр по событию">
                <SelectValue placeholder="Все события" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Все события</SelectItem>
                {AUDIT_ACTIONS.map((action) => (
                  <SelectItem key={action.value} value={action.value}>
                    {action.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={userFilter}
              onValueChange={(value) => {
                setUserFilter(value);
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Фильтр по пользователю">
                <SelectValue placeholder="Все пользователи" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Все пользователи</SelectItem>
                {users.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.username}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              {filtersActive ? (
                <Button variant="outline" onClick={resetFilters}>
                  <X /> Сбросить
                </Button>
              ) : null}
              <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground lg:ml-0">
                Записей: <strong className="text-foreground">{total}</strong>
              </span>
            </div>
          </div>
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Search className="size-3.5" /> Фильтр по событию и пользователю применяется на сервере. Метаданные очищаются от секретов перед записью.
          </p>

          {loading ? (
            <div className="space-y-2 pt-2">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <AlertTriangle className="size-6 text-destructive" />
              <p className="text-sm font-semibold">{error}</p>
              <Button variant="outline" size="sm" onClick={() => void load(page, actionFilter, userFilter)}>
                Повторить
              </Button>
            </div>
          ) : logs.length === 0 ? (
            <EmptyState
              icon={<ListChecks className="size-5" />}
              title="Записей не найдено"
              description={filtersActive ? "Попробуйте изменить фильтры." : "Журнал аудита пока пуст."}
              action={filtersActive ? <Button variant="outline" onClick={resetFilters}><X /> Сбросить фильтры</Button> : undefined}
              className="border-0 bg-transparent"
            />
          ) : (
            <>
              <ul className="space-y-2.5 md:hidden">
                {logs.map((log) => (
                  <li key={log.id} className="rounded-xl border border-border/70 bg-card p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Badge variant={auditTone(log.action)} className="normal-case tracking-normal">
                          {auditLabel(log.action)}
                        </Badge>
                        <span className="mt-1 block break-all font-mono text-[10px] text-muted-foreground">{log.action}</span>
                      </div>
                      <span className="shrink-0 text-right text-[10px] text-muted-foreground" title={formatDateTime(log.createdAt)}>
                        {formatRelative(log.createdAt)}
                        <span className="mt-0.5 block opacity-80">{formatDateTime(log.createdAt)}</span>
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span>Пользователь: <strong className="text-foreground">{log.username ?? "—"}</strong></span>
                      <span>Инициатор: <strong className="text-foreground">{log.actorUsername ?? "система"}</strong></span>
                      <span>IP: <strong className="font-mono text-foreground">{log.ip ?? "—"}</strong></span>
                      {log.entityType ? (
                        <span>{log.entityType}{log.entityId ? ` · ${log.entityId.slice(0, 8)}…` : ""}</span>
                      ) : null}
                    </div>
                    <p className="mt-2 break-words rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">{metadataSummary(log.metadata)}</p>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto rounded-xl border border-border/70 md:block">
                <table className="w-full min-w-[980px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                      <th className="px-4 py-3 font-bold">Время</th>
                      <th className="px-4 py-3 font-bold">Событие</th>
                      <th className="px-4 py-3 font-bold">Пользователь</th>
                      <th className="px-4 py-3 font-bold">Инициатор</th>
                      <th className="px-4 py-3 font-bold">IP</th>
                      <th className="px-4 py-3 font-bold">Детали</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {logs.map((log) => (
                      <tr key={log.id} className="align-top transition-colors hover:bg-muted/30">
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground" title={formatDateTime(log.createdAt)}>
                          {formatDateTime(log.createdAt)}
                          <span className="block text-[10px] opacity-70">{formatRelative(log.createdAt)}</span>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={auditTone(log.action)} className="normal-case tracking-normal">
                            {auditLabel(log.action)}
                          </Badge>
                          <span className="mt-1 block font-mono text-[10px] text-muted-foreground">{log.action}</span>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold">{log.username ?? "—"}</span>
                          {log.entityType ? (
                            <span className="mt-0.5 block text-[10px] text-muted-foreground">
                              {log.entityType}
                              {log.entityId ? ` · ${log.entityId.slice(0, 8)}…` : ""}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-xs">{log.actorUsername ?? "система"}</td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{log.ip ?? "—"}</td>
                        <td className="max-w-[280px] px-4 py-3">
                          <span className="block truncate text-xs text-muted-foreground" title={metadataSummary(log.metadata)}>
                            {metadataSummary(log.metadata)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-muted-foreground">
                  Страница <strong className="text-foreground">{page}</strong> из {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    <ChevronLeft /> Назад
                  </Button>
                  <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    Вперёд <ChevronRight />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {page === 1 ? (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-4 text-primary" />
              <CardTitle>Последние события безопасности</CardTitle>
            </div>
            <p className="text-xs text-muted-foreground">Неудачные входы, временные блокировки, ошибки подтверждения администратора и другие сигналы.</p>
          </CardHeader>
          <CardContent className="pt-0">
            {events.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">Событий безопасности пока нет.</p>
            ) : (
              <ul className="divide-y divide-border/70">
                {events.slice(0, 15).map((event) => (
                  <li key={event.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-bold">{eventLabel(event.type)}</p>
                        <Badge variant={severityTone(event.severity)} className="px-1.5 py-0 text-[9px]">
                          {event.severity}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {event.username ?? "неизвестный пользователь"} · IP {event.ip ?? "—"}
                        {event.userAgent ? <span className="hidden md:inline"> · {event.userAgent}</span> : null}
                      </p>
                      {event.metadata && Object.keys(event.metadata).length > 0 ? (
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80" title={metadataSummary(event.metadata)}>
                          {metadataSummary(event.metadata)}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[11px] text-muted-foreground" title={formatDateTime(event.createdAt)}>
                      {formatRelative(event.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
