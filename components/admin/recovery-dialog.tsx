"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  LifeBuoy,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type {
  AdminRecoveryStatusDTO,
  AdminUserDTO,
  RecoveryRequestDTO,
  RecoveryRequestStatus,
  TrustedDeviceDTO,
} from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

const STATUS_LABEL: Record<RecoveryRequestStatus, string> = {
  pending: "Ожидает подтверждения",
  confirmed: "Подтверждена пользователем",
  completed: "Завершена",
  cancelled: "Отменена",
  expired: "Истекла",
  failed: "Ошибка",
};

function statusBadge(request: RecoveryRequestDTO) {
  switch (request.status) {
    case "pending":
      return <Badge variant="warning">Ожидает подтверждения</Badge>;
    case "confirmed":
      return <Badge variant="default">Подтверждена</Badge>;
    case "completed":
      return <Badge variant="success">Завершена</Badge>;
    case "cancelled":
      return <Badge variant="outline">Отменена</Badge>;
    case "expired":
      return <Badge variant="outline">Истекла</Badge>;
    default:
      return <Badge variant="destructive">Ошибка</Badge>;
  }
}

export function AdminRecoveryDialog({
  user,
  onClose,
  onChanged,
}: {
  user: AdminUserDTO | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [status, setStatus] = React.useState<AdminRecoveryStatusDTO | null>(null);
  const [devices, setDevices] = React.useState<TrustedDeviceDTO[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [action, setAction] = React.useState<"initiate" | "cancel" | null>(null);
  const [adminPassword, setAdminPassword] = React.useState("");
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(
    async (userId: string) => {
      try {
        const [result, deviceResult] = await Promise.all([
          apiFetch<AdminRecoveryStatusDTO>(`/api/admin/users/${userId}/recovery`),
          apiFetch<{ devices: TrustedDeviceDTO[] }>(`/api/admin/users/${userId}/devices`),
        ]);
        setStatus(result);
        setDevices(deviceResult.devices);
        setLoadError(null);
      } catch (err) {
        setLoadError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    setStatus(null);
    setDevices([]);
    setLoadError(null);
    setAction(null);
    setAdminPassword("");
    setActionError(null);
    setBusy(false);
    if (!user) return;
    setLoading(true);
    void load(user.id);
  }, [user, load]);

  React.useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !busy) void load(user.id);
    }, 10_000);
    return () => clearInterval(timer);
  }, [user, busy, load]);

  const activeRequest = status?.activeRequest ?? null;

  const doAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !action || busy) return;
    if (!adminPassword) {
      setActionError("Введите пароль администратора.");
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      if (action === "initiate") {
        await apiFetch(`/api/admin/users/${user.id}/recovery`, {
          body: { adminPassword },
        });
        toast.success("Запрос на восстановление создан", {
          description: "Пользователь увидит уведомление и должен подтвердить заявку в течение 30 минут.",
        });
      } else if (activeRequest) {
        await apiFetch(`/api/admin/recovery/${activeRequest.id}/cancel`, {
          body: { adminPassword },
        });
        toast.success("Заявка на восстановление отменена");
      }
      setAdminPassword("");
      setAction(null);
      setBusy(false);
      await load(user.id);
      onChanged();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={user !== null} onOpenChange={(next) => (next ? null : !busy && onClose())}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <LifeBuoy className="size-5" />
          </div>
          <DialogTitle>Восстановление доступа — {user?.username}</DialogTitle>
          <DialogDescription>
            Администратор только запускает и отменяет заявку. Ключ восстановления, мастер-пароль, ключ хранилища и зашифрованные данные пользователю
            принадлежат только ему и администратору недоступны.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[68vh] space-y-4 overflow-y-auto px-4 pb-5 sm:px-6">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Безопасность хранилища</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => user && void load(user.id)}
              disabled={loading || busy}
            >
              <RefreshCw className={loading ? "animate-spin" : ""} /> Обновить
            </Button>
          </div>

          {loading && !status ? (
            <div className="space-y-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-center text-sm">
              <AlertTriangle className="size-5 text-destructive" />
              <p className="font-semibold">{loadError}</p>
              <Button variant="outline" size="sm" onClick={() => user && void load(user.id)}>
                Повторить
              </Button>
            </div>
          ) : status ? (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-border/70 bg-muted/30 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Статус хранилища</p>
                  <p className="mt-1 flex items-center gap-2 text-sm font-bold">
                    {status.vaultConfigured ? (
                      <>
                        <ShieldCheck className="size-4 text-[var(--success)]" /> Защищено
                      </>
                    ) : (
                      <>
                        <XCircle className="size-4 text-muted-foreground" /> Не настроено
                      </>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-border/70 bg-muted/30 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Recovery Key</p>
                  <p className="mt-1 flex items-center gap-2 text-sm font-bold">
                    {status.recoveryConfigured ? (
                      <>
                        <CheckCircle2 className="size-4 text-[var(--success)]" /> Настроен
                      </>
                    ) : (
                      <>
                        <XCircle className="size-4 text-muted-foreground" /> Не настроен
                      </>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-border/70 bg-muted/30 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Активная заявка</p>
                  <p className="mt-1 flex items-center gap-2 text-sm font-bold">
                    {activeRequest ? (
                      <>
                        <Clock3 className="size-4 text-[var(--warning)]" /> {STATUS_LABEL[activeRequest.status]}
                      </>
                    ) : (
                      "Нет"
                    )}
                  </p>
                  {activeRequest ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      до {formatDateTime(activeRequest.expiresAt)}
                    </p>
                  ) : null}
                </div>
                <div className="rounded-xl border border-border/70 bg-muted/30 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Последнее восстановление</p>
                  <p className="mt-1 text-sm font-bold">
                    {status.lastCompletedAt ? formatDateTime(status.lastCompletedAt) : "Не выполнялось"}
                  </p>
                </div>
              </div>

              {activeRequest ? (
                <div className="space-y-2 rounded-xl border border-primary/30 bg-accent/40 p-3.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">Текущая заявка</p>
                    {statusBadge(activeRequest)}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Инициатор: {activeRequest.initiatedBy.username ?? "администратор"} · создана {formatDateTime(activeRequest.createdAt)} · действует до{" "}
                    {formatDateTime(activeRequest.expiresAt)}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Пользователь должен сам подтвердить заявку паролем входа, ввести свой ключ восстановления и задать новый мастер-пароль. Администратор
                    не может завершить восстановление вместо пользователя.
                  </p>
                </div>
              ) : null}

              {!action ? (
                <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-muted-foreground">
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
                    <p>
                      Восстановление возможно только при сохранённом у пользователя Recovery Key. Без него старые зашифрованные данные вернуть нельзя.
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {activeRequest ? (
                      <Button variant="outline" onClick={() => setAction("cancel")}>
                        <XCircle /> Отменить заявку
                      </Button>
                    ) : (
                      <Button
                        onClick={() => setAction("initiate")}
                        disabled={!status.vaultConfigured || !status.recoveryConfigured}
                      >
                        <LifeBuoy /> Инициировать восстановление
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={doAction} className="space-y-3 rounded-xl border border-primary/30 bg-card p-3.5" noValidate>
                  <div className="flex items-start gap-2.5 text-sm">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
                    <p className="leading-relaxed">
                      {action === "initiate"
                        ? "Создать заявку на 30 минут? Пользователь получит уведомление и сам задаст новый мастер-пароль. Администратор не увидит его ключи и данные."
                        : "Отменить активную заявку? Пользователь больше не сможет завершить восстановление по ней."}
                    </p>
                  </div>
                  <Field label="Пароль администратора" htmlFor="recovery-admin-password" hint="Повторная проверка полномочий">
                    <Input
                      id="recovery-admin-password"
                      type="password"
                      value={adminPassword}
                      onChange={(event) => setAdminPassword(event.target.value)}
                      autoComplete="current-password"
                      autoFocus
                      maxLength={256}
                      className="font-mono"
                      aria-invalid={Boolean(actionError)}
                    />
                  </Field>
                  {actionError ? (
                    <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" /> {actionError}
                    </p>
                  ) : null}
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setAction(null);
                        setAdminPassword("");
                        setActionError(null);
                      }}
                    >
                      Назад
                    </Button>
                    <Button type="submit" disabled={busy} variant={action === "cancel" ? "destructive" : "default"}>
                      {busy ? <Loader2 className="animate-spin" /> : action === "cancel" ? <XCircle /> : <LifeBuoy />}
                      {busy
                        ? "Проверяем…"
                        : action === "cancel"
                          ? "Отменить заявку"
                          : "Подтвердить и создать заявку"}
                    </Button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Доверенные устройства
                </p>
                {devices.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/80 p-4 text-center text-xs text-muted-foreground">
                    Доверенных устройств нет. Администратор видит только метаданные и не имеет доступа к ключам устройства.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
                    {devices.map((device) => (
                      <li key={device.id} className="space-y-1 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{device.name}</span>
                          <Badge variant={device.status === "active" ? "success" : device.status === "disabled" ? "warning" : "outline"}>
                            {device.status === "active" ? "Активно" : device.status === "disabled" ? "Отключено" : "Отозвано"}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">
                          {device.browser} · {device.os} · добавлено {formatDateTime(device.enrolledAt)}
                        </p>
                        <p className="text-muted-foreground">
                          Последняя проверка: {device.lastVerifiedAt ? formatDateTime(device.lastVerifiedAt) : "не выполнялась"}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  История восстановления
                </p>
                {status.history.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/80 p-4 text-center text-xs text-muted-foreground">
                    Заявок на восстановление ещё не было.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
                    {status.history.map((request) => (
                      <li key={request.id} className="space-y-1 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {statusBadge(request)}
                          <span className="text-muted-foreground">Создана: {formatDateTime(request.createdAt)}</span>
                        </div>
                        <p className="text-muted-foreground">Инициатор: {request.initiatedBy.username ?? "—"}</p>
                        {request.completedAt ? (
                          <p className="text-muted-foreground">Завершена: {formatDateTime(request.completedAt)}</p>
                        ) : null}
                        {request.cancelledAt ? (
                          <p className="text-muted-foreground">Отменена: {formatDateTime(request.cancelledAt)}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
