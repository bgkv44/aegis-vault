"use client";

import * as React from "react";
import { toast } from "sonner";
import { Activity, AlertTriangle, CheckCircle2, Clock, Cpu, Database, HardDrive, RefreshCw, Server, ShieldCheck, XCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";

type SystemStatus = {
  app: { status: "ok"; version: string; environment: string; uptimeSeconds: number; node: string; memoryMb: number };
  database: { status: "ok" | "error"; latencyMs: number; vaults: number; items: number; notes: number; sessions: number };
  redis: { status: "ok" | "error"; latencyMs: number };
  timestamp: string;
};

function formatUptime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} д`);
  if (hours > 0) parts.push(`${hours} ч`);
  if (minutes > 0) parts.push(`${minutes} мин`);
  if (days === 0) parts.push(`${seconds} с`);
  return parts.join(" ");
}

function StatusPill({ ok }: { ok: boolean }) {
  return ok ? (
    <Badge variant="success" className="gap-1">
      <CheckCircle2 className="size-3" /> Работает
    </Badge>
  ) : (
    <Badge variant="destructive" className="gap-1">
      <XCircle className="size-3" /> Ошибка
    </Badge>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2.5 last:border-0">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon} {label}
      </span>
      <span className="min-w-0 break-words text-right font-mono text-xs font-semibold text-foreground">{value}</span>
    </div>
  );
}

export default function AdminSystemPage() {
  const [status, setStatus] = React.useState<SystemStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await apiFetch<SystemStatus>("/api/admin/system");
      setStatus(result);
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

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Состояние системы"
        description="Техническое состояние приложения, PostgreSQL и Redis. Здесь нет и не может быть расшифрованных данных пользователей."
        actions={
          <Button variant="outline" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      {loading && !status ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 w-full rounded-2xl" />
          ))}
        </div>
      ) : error && !status ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="size-7 text-destructive" />
            <p className="text-sm font-semibold">{error}</p>
            <Button variant="outline" onClick={() => void load()}>
              Повторить
            </Button>
          </CardContent>
        </Card>
      ) : status ? (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/80 bg-card px-4 py-3 text-xs shadow-[var(--shadow-soft)]">
            <span className="flex items-center gap-1.5 font-semibold text-foreground">
              <Activity className="size-4 text-primary" /> Снимок на {formatDateTime(status.timestamp)}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Приложение:</span> <StatusPill ok={status.app.status === "ok"} />
              <span className="text-muted-foreground">PostgreSQL:</span> <StatusPill ok={status.database.status === "ok"} />
              <span className="text-muted-foreground">Redis:</span> <StatusPill ok={status.redis.status === "ok"} />
            </span>
          </div>

          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                      <Cpu className="size-5" />
                    </span>
                    <div>
                      <CardTitle>Приложение</CardTitle>
                      <p className="mt-0.5 text-xs text-muted-foreground">Next.js · Node.js runtime</p>
                    </div>
                  </div>
                  <StatusPill ok={status.app.status === "ok"} />
                </div>
              </CardHeader>
              <CardContent className="pt-1">
                <Row icon={<Activity className="size-3.5" />} label="Версия" value={status.app.version} />
                <Row icon={<Server className="size-3.5" />} label="Окружение" value={status.app.environment} />
                <Row icon={<Server className="size-3.5" />} label="Node.js" value={status.app.node} />
                <Row icon={<Clock className="size-3.5" />} label="Аптайм" value={formatUptime(status.app.uptimeSeconds)} />
                <Row icon={<HardDrive className="size-3.5" />} label="Память (RSS)" value={`${status.app.memoryMb} МБ`} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                      <Database className="size-5" />
                    </span>
                    <div>
                      <CardTitle>PostgreSQL</CardTitle>
                      <p className="mt-0.5 text-xs text-muted-foreground">Основное хранилище метаданных и шифротекста</p>
                    </div>
                  </div>
                  <StatusPill ok={status.database.status === "ok"} />
                </div>
              </CardHeader>
              <CardContent className="pt-1">
                <Row icon={<Clock className="size-3.5" />} label="Задержка health-check" value={`${status.database.latencyMs} мс`} />
                <Row icon={<ShieldCheck className="size-3.5" />} label="Хранилищ" value={status.database.vaults} />
                <Row icon={<ShieldCheck className="size-3.5" />} label="Записей (шифротекст)" value={status.database.items} />
                <Row icon={<ShieldCheck className="size-3.5" />} label="Заметок (шифротекст)" value={status.database.notes} />
                <Row icon={<ShieldCheck className="size-3.5" />} label="Активных сеансов" value={status.database.sessions} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                      <Server className="size-5" />
                    </span>
                    <div>
                      <CardTitle>Redis</CardTitle>
                      <p className="mt-0.5 text-xs text-muted-foreground">Лимиты запросов, блокировки входа, состояния 2FA</p>
                    </div>
                  </div>
                  <StatusPill ok={status.redis.status === "ok"} />
                </div>
              </CardHeader>
              <CardContent className="pt-1">
                <Row icon={<Clock className="size-3.5" />} label="PING" value={`${status.redis.latencyMs} мс`} />
                <Row icon={<ShieldCheck className="size-3.5" />} label="Состояние" value={status.redis.status === "ok" ? "PONG" : "Нет ответа"} />
                <div className="mt-3 rounded-xl bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  Redis не хранит секреты пользователей: только счётчики лимитов и временные ключи подтверждения с TTL. При недоступности Redis вход
                  блокируется по принципу fail-closed.
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Что администратор не видит</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 pt-0 text-xs leading-relaxed text-muted-foreground sm:grid-cols-3">
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <p className="text-sm font-bold text-foreground">Пароли и мастер-пароли</p>
                <p className="mt-1">Пароль входа хранится как Argon2id-хеш. Мастер-пароль не хранится и не передаётся на сервер.</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <p className="text-sm font-bold text-foreground">Записи и заметки</p>
                <p className="mt-1">Сервер видит только шифротекст XChaCha20-Poly1305, nonce и идентификаторы связей.</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <p className="text-sm font-bold text-foreground">Ключи хранилищ</p>
                <p className="mt-1">Ключ хранилища существует в открытом виде только в памяти браузера после ввода мастер-пароля.</p>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
