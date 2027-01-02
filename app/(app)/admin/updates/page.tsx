"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { UpdateConsole } from "@/components/admin/update-console";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";

type UpdateRelease = {
  version: string;
  tag: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string | null;
};

type UpdateRequestState = {
  id: string | null;
  state: "requested" | "running" | "done" | "failed";
  target: string;
  step: string | null;
  error: string | null;
  logs: string[];
  requestedAt: string | null;
  updatedAt: string | null;
};

type UpdateStatus = {
  currentVersion: string;
  repo: string;
  repoUrl: string;
  latest: UpdateRelease | null;
  releases: UpdateRelease[];
  updateAvailable: boolean;
  check: { state: "ok" | "error"; checkedAt: string; error: string | null };
  helper: { installed: boolean };
  request: UpdateRequestState | null;
  requestPending: boolean;
  manualCommand: string;
};

function ReleaseBody({ body }: { body: string }) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  if (!body.trim()) {
    return <p className="text-xs text-muted-foreground">Автор релиза не добавил описание изменений.</p>;
  }
  return (
    <div className="max-h-96 space-y-1.5 overflow-y-auto rounded-xl border border-border/70 bg-muted/25 p-4 text-xs leading-relaxed text-muted-foreground">
      {lines.map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line || line.startsWith("```")) return <div key={index} className="h-1.5" />;
        if (/^#{1,6}\s/.test(line)) {
          return (
            <p key={index} className="pt-1 text-sm font-bold text-foreground">
              {line.replace(/^#+\s*/, "")}
            </p>
          );
        }
        if (/^[-*]\s/.test(line)) {
          return (
            <p key={index} className="flex gap-2">
              <span aria-hidden="true">•</span>
              <span className="min-w-0 break-words">{line.replace(/^[-*]\s+/, "")}</span>
            </p>
          );
        }
        return (
          <p key={index} className="break-words">
            {line}
          </p>
        );
      })}
    </div>
  );
}

const UPDATE_STEPS = [
  { key: "checking", label: "Проверка версии и окружения" },
  { key: "downloading", label: "Скачивание релиза и проверка SHA256" },
  { key: "extracting", label: "Распаковка и проверка архива" },
  { key: "backup", label: "Резервная копия файлов" },
  { key: "installing", label: "Установка новых файлов" },
  { key: "starting", label: "Сборка и запуск контейнеров" },
  { key: "verifying", label: "Ожидание готовности приложения" },
  { key: "verifying_https", label: "Проверка HTTPS" },
  { key: "done", label: "Готово" },
] as const;

function stepLabel(step: string | null): string {
  return UPDATE_STEPS.find((stage) => stage.key === step)?.label ?? "подготовка";
}

function RequestStateCard({
  request,
  restarting,
  currentVersion,
  latestVersion,
}: {
  request: UpdateRequestState;
  restarting: boolean;
  currentVersion: string;
  latestVersion: string | null;
}) {
  const pending = request.state === "requested" || request.state === "running";
  const newerRelease = pending && latestVersion && `v${latestVersion}` !== request.target ? latestVersion : null;
  const currentIndex =
    request.state === "done" ? UPDATE_STEPS.length - 1 : UPDATE_STEPS.findIndex((stage) => stage.key === request.step);
  const label =
    request.state === "requested"
      ? "Запрос отправлен. Ожидаем системный обработчик обновлений…"
      : request.state === "running"
        ? `Обновление до ${request.target}: ${stepLabel(request.step)}…`
        : request.state === "done"
          ? `Обновление установлено. Текущая версия: ${currentVersion}`
          : `Ошибка обновления: ${request.error ?? "неизвестная ошибка"}`;
  const tone =
    request.state === "failed"
      ? "border-destructive/30 bg-destructive/10 text-destructive"
      : request.state === "done"
        ? "border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-[var(--success)]"
        : "border-primary/30 bg-primary/5 text-foreground";
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-soft)]">
      <div className={`flex items-start gap-3 border-b border-border/60 px-4 py-3.5 text-sm ${tone}`} role="status">
        {pending || restarting ? (
          <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
        ) : request.state === "done" ? (
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
        ) : (
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="min-w-0 space-y-1">
          <p className="font-semibold">{label}</p>
          {restarting ? <p className="text-xs opacity-80">Панель перезапускается. Подождите, страница обновится автоматически.</p> : null}
          {request.target ? <p className="font-mono text-[11px] opacity-80">Цель: {request.target}</p> : null}
          {newerRelease ? (
            <p className="text-xs opacity-90">
              Уже вышла версия {newerRelease}. Её можно будет установить после завершения обновления до {request.target}.
            </p>
          ) : null}
        </div>
      </div>

      {request.state !== "requested" ? (
        <ol className="grid gap-1.5 px-4 py-3 text-xs sm:grid-cols-2" aria-label="Этапы обновления">
          {UPDATE_STEPS.map((stage, index) => {
            const finished = request.state === "done" || (currentIndex > -1 && index < currentIndex);
            const active = request.state === "running" && index === currentIndex;
            const failed = request.state === "failed" && index === Math.max(currentIndex, 0);
            return (
              <li
                key={stage.key}
                className={
                  failed
                    ? "flex items-center gap-2 text-destructive"
                    : active
                      ? "flex items-center gap-2 font-semibold text-foreground"
                      : finished
                        ? "flex items-center gap-2 text-muted-foreground"
                        : "flex items-center gap-2 text-muted-foreground/60"
                }
              >
                {failed ? (
                  <AlertTriangle className="size-3.5 shrink-0" />
                ) : active ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin" />
                ) : finished ? (
                  <CheckCircle2 className="size-3.5 shrink-0 text-[var(--success)]" />
                ) : (
                  <Circle className="size-3.5 shrink-0" />
                )}
                <span>{stage.label}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="px-4 pb-4">
        <UpdateConsole logs={request.logs ?? []} pending={pending} target={request.target} />
      </div>
    </div>
  );
}

export default function AdminUpdatesPage() {
  const [status, setStatus] = React.useState<UpdateStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reauthOpen, setReauthOpen] = React.useState(false);
  const [restarting, setRestarting] = React.useState(false);

  const load = React.useCallback(async (refresh = false, silent = false) => {
    if (refresh) setRefreshing(true);
    else if (!silent) setLoading(true);
    try {
      const result = await apiFetch<UpdateStatus>(`/api/admin/updates${refresh ? "?refresh=1" : ""}`);
      setStatus(result);
      setError(null);
      setRestarting(false);
    } catch (err) {
      if (silent) {
        setRestarting(true);
      } else {
        setError(errorMessage(err));
        if (refresh) toast.error(errorMessage(err));
      }
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!status?.requestPending) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const next = await apiFetch<UpdateStatus>("/api/admin/updates");
        if (!active) return;
        setStatus(next);
        setRestarting(false);
      } catch {
        if (active) setRestarting(true);
      }
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [status?.requestPending]);

  const handleUpdate = async (adminPassword: string) => {
    if (!status?.latest) return;
    const result = await apiFetch<UpdateStatus>("/api/admin/updates", {
      method: "POST",
      body: { adminPassword },
    });
    setStatus(result);
    setReauthOpen(false);
    setRestarting(false);
    toast.success("Обновление запущено", { description: `Сервер начинает установку версии ${result.latest?.version ?? ""}.` });
  };

  const pending = Boolean(status?.requestPending);

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Обновления"
        description="Проверка новых релизов на GitHub. Установка обновления выполняется на сервере: приложение и база данных сохраняются."
        actions={
          <Button variant="outline" onClick={() => void load(true)} disabled={loading || refreshing}>
            <RefreshCw className={refreshing ? "animate-spin" : undefined} /> Проверить обновления
          </Button>
        }
      />

      {loading && !status ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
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
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                  <Download className="size-5" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">Установленная версия</p>
                  <p className="font-mono text-lg font-extrabold">{status.currentVersion}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>
                  Проверено: {formatDateTime(status.check.checkedAt)}
                </span>
                <a href={status.repoUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                  GitHub: {status.repo} <ExternalLink className="size-3" />
                </a>
              </div>
            </CardContent>
          </Card>

          {status.check.state === "error" ? (
            <div className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3.5 text-sm text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <p>{status.check.error ?? "Не удалось проверить обновления."}</p>
            </div>
          ) : null}

          {status.request ? (
            <RequestStateCard
              request={status.request}
              restarting={restarting}
              currentVersion={status.currentVersion}
              latestVersion={status.latest?.version ?? null}
            />
          ) : null}

          {status.requestPending ? null : status.updateAvailable && status.latest ? (
            <>
              <Card className="border-primary/35 bg-primary/[0.04]">
                <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                      <Sparkles className="size-5" />
                    </span>
                    <div>
                      <CardTitle>Доступна версия {status.latest.version}</CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Сейчас установлена {status.currentVersion}
                        {status.latest.publishedAt ? ` · опубликовано ${formatDateTime(status.latest.publishedAt)}` : ""}
                      </p>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" asChild>
                    <a href={status.latest.htmlUrl} target="_blank" rel="noreferrer">
                      Релиз на GitHub <ExternalLink />
                    </a>
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4 pt-0">
                  <div className="space-y-4">
                    {status.releases.map((release) => (
                      <div key={release.tag} className="space-y-2">
                        <p className="text-sm font-bold text-foreground">
                          Версия {release.version}
                          {release.publishedAt ? <span className="ml-2 text-xs font-normal text-muted-foreground">{formatDateTime(release.publishedAt)}</span> : null}
                        </p>
                        <ReleaseBody body={release.body} />
                      </div>
                    ))}
                  </div>

                  {status.helper.installed ? (
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-card/70 p-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-bold">Установить обновление из панели</p>
                        <p className="text-xs text-muted-foreground">
                          Сервер скачает релиз, проверит SHA256, обновит файлы, пересоберёт контейнеры и перезапустит приложение. На время сборки панель будет недоступна.
                        </p>
                      </div>
                      <Button onClick={() => setReauthOpen(true)} disabled={pending || restarting}>
                        {pending ? <Loader2 className="animate-spin" /> : <Download />}
                        Установить {status.latest.version}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/25 p-4 text-xs leading-relaxed text-muted-foreground">
                      <Info className="mt-0.5 size-4 shrink-0 text-primary" />
                      <div className="min-w-0 space-y-2">
                        <p className="font-bold text-foreground">Автоматическое обновление из панели не настроено</p>
                        <p>Выполните на сервере в папке проекта команду — она скачает этот релиз, проверит SHA256, обновит файлы и перезапустит контейнеры:</p>
                        <code className="block overflow-x-auto rounded-lg bg-background/80 px-3 py-2 font-mono text-xs text-foreground">{status.manualCommand}</code>
                        <p>Чтобы включить установку кнопкой из панели, заново запустите установщик: <code className="font-mono">sudo bash install.sh</code> (он настроит системный обработчик, если на сервере есть systemd).</p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : status.check.state === "ok" && status.latest ? (
            <Card>
              <CardContent className="flex items-start gap-3 py-5">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[var(--success)]" />
                <div>
                  <p className="text-sm font-bold">Установлена последняя версия</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Актуальный релиз: {status.latest.version}.
                    {status.latest.publishedAt ? ` Опубликован ${formatDateTime(status.latest.publishedAt)}.` : ""}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : status.check.state === "ok" ? (
            <Card>
              <CardContent className="flex items-start gap-3 py-5">
                <Info className="mt-0.5 size-5 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-bold">Релизов на GitHub пока нет</p>
                  <p className="mt-1 text-xs text-muted-foreground">Когда в репозитории появится опубликованный релиз, здесь будет уведомление о новой версии и списке изменений.</p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {status.request?.state === "failed" && status.updateAvailable ? (
            <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3.5 text-sm text-foreground">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <p>Если ошибка повторяется, проверьте журнал обновления на сервере и попробуйте вручную: <code className="font-mono">{status.manualCommand}</code></p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="gap-1">
              {status.helper.installed ? "Автообновление готово" : "Только ручная команда"}
            </Badge>
            <Link href="/admin/system" className="font-semibold text-primary hover:underline">
              Состояние системы
            </Link>
          </div>

          <ReauthDialog
            open={reauthOpen}
            title={`Установить обновление ${status.latest?.version ?? ""}?`}
            description={
              <span>
                Сервер скачает релиз {status.latest?.tag}, проверит контрольную сумму, обновит файлы и перезапустит приложение. Данные, <code>.env</code> и ключ резервных копий сохранятся. Панель будет
                недоступна на время сборки.
              </span>
            }
            confirmLabel="Запустить обновление"
            destructive
            passwordHint="Подтвердите установку обновления"
            onClose={() => setReauthOpen(false)}
            onConfirm={handleUpdate}
          />
        </>
      ) : null}
    </div>
  );
}
