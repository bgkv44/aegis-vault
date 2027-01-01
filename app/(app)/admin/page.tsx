"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  ListChecks,
  MonitorSmartphone,
  RefreshCw,
  Server,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import { PageHeader, EmptyState } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { auditLabel, auditTone, eventLabel, severityTone } from "@/components/admin/audit-label";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type { AuditLogDTO, SecurityEventDTO } from "@/lib/types";
import { cn, formatDateTime, formatRelative } from "@/lib/utils";

type DashboardStats = {
  users: { total: number; active: number; blocked: number; pending: number };
  activeSessions: number;
  failedLogins24h: number;
  suspiciousEvents24h: number;
  recentLogins: AuditLogDTO[];
  recentEvents: SecurityEventDTO[];
  service: { database: boolean; redis: boolean };
};

function Stat({ label, value, icon, hint, href }: { label: string; value: number; icon: React.ReactNode; hint?: string; href?: string }) {
  const inner = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="flex size-9 items-center justify-center rounded-xl bg-secondary text-primary sm:size-10">{icon}</span>
        {href ? <ArrowRight className="size-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5" /> : null}
      </div>
      <p className="mt-3 text-2xl font-extrabold tabular-nums tracking-tight sm:mt-4 sm:text-3xl">{value}</p>
      <p className="mt-0.5 text-sm font-bold">{label}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </>
  );
  if (href) {
    return (
      <Link
        href={href}
        className="group rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)] transition-all hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-lift)] sm:p-5"
      >
        {inner}
      </Link>
    );
  }
  return <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)] sm:p-5">{inner}</div>;
}

function ServiceBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold",
        ok
          ? "border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-[var(--success)]"
          : "border-destructive/30 bg-destructive/10 text-destructive",
      )}
    >
      <span className={cn("size-1.5 rounded-full", ok ? "bg-[var(--success)]" : "bg-destructive")} />
      {label}: {ok ? "работает" : "недоступен"}
    </span>
  );
}

export default function AdminDashboardPage() {
  const [stats, setStats] = React.useState<DashboardStats | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [updateNotice, setUpdateNotice] = React.useState<{ current: string; latest: string } | null>(null);

  const load = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await apiFetch<DashboardStats>("/api/admin/dashboard");
      setStats(result);
      setError(null);
    } catch (err) {
      if (!silent) setError(errorMessage(err));
      else toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    let active = true;
    apiFetch<{ updateAvailable: boolean; currentVersion: string; latest: { version: string } | null }>("/api/admin/updates")
      .then((result) => {
        if (active && result.updateAvailable && result.latest) setUpdateNotice({ current: result.currentVersion, latest: result.latest.version });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Обзор системы"
        description="Пользователи, сеансы, события безопасности и состояние сервисов. Содержимое чужих хранилищ администратору недоступно: сервер хранит только шифротекст."
        actions={
          <Button variant="outline" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      {updateNotice ? (
        <Link
          href="/admin/updates"
          className="flex items-center gap-3 rounded-2xl border border-primary/35 bg-primary/[0.06] px-4 py-3.5 shadow-[var(--shadow-soft)] transition-colors hover:border-primary/60 hover:bg-primary/10"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Download className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Доступна новая версия {updateNotice.latest}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Установлена {updateNotice.current}. Откройте «Обновления», чтобы посмотреть изменения и установить.
            </p>
          </div>
          <ArrowRight className="size-4 shrink-0 text-primary" />
        </Link>
      ) : null}

      {loading && !stats ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-36 w-full rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : error && !stats ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="size-7 text-destructive" />
            <p className="text-sm font-semibold">{error}</p>
            <Button variant="outline" onClick={() => void load()}>
              Повторить
            </Button>
          </CardContent>
        </Card>
      ) : stats ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <ServiceBadge ok={stats.service.database} label="PostgreSQL" />
            <ServiceBadge ok={stats.service.redis} label="Redis" />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] px-2.5 py-1 text-xs font-bold text-[var(--success)]">
              <CheckCircle2 className="size-3.5" /> Приложение: работает
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Stat label="Всего пользователей" value={stats.users.total} icon={<Users className="size-5" />} hint="включая администраторов" href="/admin/users" />
            <Stat label="Активные аккаунты" value={stats.users.active} icon={<UserCheck className="size-5" />} hint="активация завершена" href="/admin/users" />
            <Stat label="Заблокированные" value={stats.users.blocked} icon={<UserX className="size-5" />} hint="доступ запрещён" href="/admin/users" />
            <Stat label="Ожидают активации" value={stats.users.pending} icon={<UserPlus className="size-5" />} hint="ссылка ещё не использована" href="/admin/users" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <Stat label="Активные сеансы" value={stats.activeSessions} icon={<MonitorSmartphone className="size-5" />} hint="входы с действующей сессией" href="/admin/sessions" />
            <Stat label="Неудачные входы за 24 ч" value={stats.failedLogins24h} icon={<ShieldAlert className="size-5" />} hint="события auth.login_failed" href="/admin/audit" />
            <Stat label="Подозрительная активность за 24 ч" value={stats.suspiciousEvents24h} icon={<AlertTriangle className="size-5" />} hint="предупреждения и критичные события" href="/admin/audit" />
          </div>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-3 pb-2">
                <div>
                  <CardTitle>Последние входы</CardTitle>
                  <p className="mt-0.5 text-xs text-muted-foreground">Успешные авторизации пользователей</p>
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/admin/audit">
                    Журнал <ArrowRight />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent className="pt-2">
                {stats.recentLogins.length === 0 ? (
                  <EmptyState icon={<Activity className="size-5" />} title="Входов пока нет" description="Здесь появятся успешные входы пользователей." className="border-0 bg-transparent py-8" />
                ) : (
                  <ul className="divide-y divide-border/70">
                    {stats.recentLogins.map((log) => (
                      <li key={log.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-0">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-[var(--success)]">
                          <UserCheck className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold">{log.username ?? log.actorUsername ?? "Неизвестный пользователь"}</p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            IP: <span className="font-mono">{log.ip ?? "—"}</span>
                            {log.userAgent ? <span className="ml-2 hidden sm:inline">· {log.userAgent}</span> : null}
                          </p>
                        </div>
                        <span className="shrink-0 text-right text-[11px] text-muted-foreground" title={formatDateTime(log.createdAt)}>
                          {formatRelative(log.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <div className="space-y-5">
              <Card>
                <CardHeader className="flex-row items-center justify-between gap-3 pb-2">
                  <div>
                    <CardTitle>События безопасности</CardTitle>
                    <p className="mt-0.5 text-xs text-muted-foreground">Последние сигналы системы аудита</p>
                  </div>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href="/admin/audit">
                      Все <ArrowRight />
                    </Link>
                  </Button>
                </CardHeader>
                <CardContent className="pt-2">
                  {stats.recentEvents.length === 0 ? (
                    <EmptyState icon={<ListChecks className="size-5" />} title="Событий нет" description="Подозрительной активности не зафиксировано." className="border-0 bg-transparent py-8" />
                  ) : (
                    <ul className="space-y-2.5">
                      {stats.recentEvents.map((event) => (
                        <li key={event.id} className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/25 p-3">
                          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground ring-1 ring-border">
                            <ShieldAlert className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold">{eventLabel(event.type)}</p>
                              <Badge variant={severityTone(event.severity)} className="px-1.5 py-0 text-[9px]">
                                {event.severity}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {event.username ?? "неизвестный"} · IP {event.ip ?? "—"} · {formatRelative(event.createdAt)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle>Состояние сервисов</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2.5 pt-0 sm:grid-cols-2">
                  <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/25 p-3.5">
                    <span className={cn("flex size-9 items-center justify-center rounded-xl", stats.service.database ? "bg-secondary text-[var(--success)]" : "bg-destructive/10 text-destructive")}>
                      <Database className="size-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold">PostgreSQL</p>
                      <p className="text-xs text-muted-foreground">{stats.service.database ? "Подключение в норме" : "Нет подключения"}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/25 p-3.5">
                    <span className={cn("flex size-9 items-center justify-center rounded-xl", stats.service.redis ? "bg-secondary text-[var(--success)]" : "bg-destructive/10 text-destructive")}>
                      <Server className="size-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold">Redis</p>
                      <p className="text-xs text-muted-foreground">{stats.service.redis ? "Лимиты и блокировки работают" : "Недоступен — вход ограничен"}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Последние события журнала</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="divide-y divide-border/70">
                  {[...stats.recentEvents].slice(0, 5).map((event) => (
                    <li key={event.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="min-w-0 truncate">{eventLabel(event.type)}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(event.createdAt)}</span>
                    </li>
                  ))}
                  {stats.recentEvents.length === 0 ? <li className="py-3 text-xs text-muted-foreground">Записей нет.</li> : null}
                </ul>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Журнал действий</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="divide-y divide-border/70">
                  {stats.recentLogins.slice(0, 5).map((log) => (
                    <li key={log.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <Badge variant={auditTone(log.action)} className="shrink-0 normal-case tracking-normal">
                          {auditLabel(log.action)}
                        </Badge>
                        <span className="truncate text-xs text-muted-foreground">{log.username ?? "—"}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
