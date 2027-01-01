"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertCircle, Check, Loader2, MonitorSmartphone, Pencil, ShieldCheck, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Input } from "@/components/ui/input";
import { useVault } from "@/components/vault/vault-provider";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { deleteDeviceCredential, getDeviceCredential, isTrustedDeviceSupported } from "@/lib/device-store";
import type { TrustedDeviceDTO, TrustedDeviceStatus } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

function DeviceStatusBadge({ status }: { status: TrustedDeviceStatus }) {
  if (status === "active") return <Badge variant="success">Активно</Badge>;
  if (status === "disabled") return <Badge variant="warning">Автозапуск отключён</Badge>;
  return <Badge variant="outline">Отозвано</Badge>;
}

export function TrustedDevicesCard() {
  const vault = useVault();
  const [devices, setDevices] = React.useState<TrustedDeviceDTO[]>([]);
  const [localDeviceId, setLocalDeviceId] = React.useState<string | null>(null);
  const [supported, setSupported] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [enrolling, setEnrolling] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editName, setEditName] = React.useState("");
  const [revokeTarget, setRevokeTarget] = React.useState<TrustedDeviceDTO | null>(null);
  const [revoking, setRevoking] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const [result, local] = await Promise.all([
        apiFetch<{ devices: TrustedDeviceDTO[] }>("/api/account/devices"),
        getDeviceCredential(vault.user.id).catch(() => null),
      ]);
      setDevices(result.devices);
      setLocalDeviceId(local?.deviceId ?? null);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [vault.user.id]);

  React.useEffect(() => {
    setSupported(isTrustedDeviceSupported());
    void load();
  }, [load]);

  const currentDevice = devices.find((device) => device.id === localDeviceId) ?? null;
  const currentActive = currentDevice?.status === "active";
  const hasOtherActiveDevices = devices.some((device) => device.status === "active" && device.id !== localDeviceId);

  const enroll = async () => {
    if (enrolling) return;
    setEnrolling(true);
    try {
      const device = await vault.enrollCurrentDevice();
      toast.success("Автоматическая разблокировка включена для этого устройства", { description: device.name });
      await load();
    } catch (error) {
      toast.error("Не удалось включить автоматическую разблокировку", { description: errorMessage(error) });
    } finally {
      setEnrolling(false);
    }
  };

  const forgetLocalCredential = async (deviceId: string) => {
    if (deviceId !== localDeviceId) return;
    await deleteDeviceCredential(vault.user.id).catch(() => {});
    await vault.refreshDeviceCredential();
  };

  const startRename = (device: TrustedDeviceDTO) => {
    setEditingId(device.id);
    setEditName(device.name);
  };

  const saveRename = async (device: TrustedDeviceDTO) => {
    const name = editName.trim();
    if (!name) {
      toast.error("Введите название устройства");
      return;
    }
    setBusyId(device.id);
    try {
      await apiFetch(`/api/account/devices/${device.id}`, { method: "PATCH", body: { name } });
      setEditingId(null);
      await load();
      toast.success("Название устройства изменено");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const disable = async (device: TrustedDeviceDTO) => {
    if (busyId) return;
    setBusyId(device.id);
    try {
      await apiFetch(`/api/account/devices/${device.id}/disable`, { method: "POST" });
      await forgetLocalCredential(device.id);
      await load();
      toast.success("Автоматическая разблокировка отключена на устройстве", { description: device.name });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      const result = await apiFetch<{ device: TrustedDeviceDTO; revokedSessions: number }>(
        `/api/account/devices/${revokeTarget.id}/revoke`,
        { method: "POST" },
      );
      await forgetLocalCredential(revokeTarget.id);
      setRevokeTarget(null);
      await load();
      toast.success("Устройство отозвано", {
        description:
          result.revokedSessions > 0
            ? `Завершено связанных сеансов: ${result.revokedSessions}.`
            : "Автоматическая разблокировка на нём больше недоступна.",
      });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <MonitorSmartphone className="size-5" />
          </span>
          <div>
            <CardTitle>Доверенные устройства</CardTitle>
            <CardDescription className="mt-1">
              Автоматическая разблокировка без мастер-пароля на выбранных браузерах. Мастер-пароль остаётся основным способом входа.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/30 p-4" data-testid="trusted-device-status">
          <span
            className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
              currentActive ? "bg-secondary text-[var(--success)]" : "bg-secondary text-warning"
            }`}
          >
            <ShieldCheck className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">
              {currentActive
                ? "Автоматическая разблокировка включена для этого устройства."
                : "Требуется мастер-пароль."}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {supported
                ? "Ключи устройства хранятся только в этом браузерном профиле и не передаются на сервер. При очистке данных сайта потребуется мастер-пароль."
                : "Этот браузер не поддерживает локальное хранение ключей устройства. Используйте мастер-пароль."}
            </p>
            {supported && !currentActive ? (
              <Button type="button" size="sm" className="mt-3" onClick={() => void enroll()} disabled={enrolling}>
                {enrolling ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
                {enrolling ? "Регистрируем…" : localDeviceId ? "Запомнить это устройство снова" : "Запомнить это устройство"}
              </Button>
            ) : null}
          </div>
        </div>

        {loadError ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {loadError}
          </p>
        ) : null}

        {loading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Загружаем устройства…
          </div>
        ) : devices.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/80 p-4 text-center text-xs text-muted-foreground">
            Доверенных устройств пока нет.
          </p>
        ) : (
          <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
            {devices.map((device) => {
              const isCurrent = device.id === localDeviceId;
              const busy = busyId === device.id;
              return (
                <li key={device.id} className="space-y-2 p-3.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {editingId === device.id ? (
                        <div className="flex max-w-sm items-center gap-2">
                          <Input
                            value={editName}
                            onChange={(event) => setEditName(event.target.value.slice(0, 60))}
                            maxLength={60}
                            aria-label="Название устройства"
                            className="h-9"
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label="Сохранить название"
                            disabled={busy}
                            onClick={() => void saveRename(device)}
                          >
                            {busy ? <Loader2 className="animate-spin" /> : <Check />}
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Отменить переименование"
                            disabled={busy}
                            onClick={() => setEditingId(null)}
                          >
                            <X />
                          </Button>
                        </div>
                      ) : (
                        <p className="text-sm font-bold">
                          {device.name}
                          {isCurrent ? <span className="ml-2 text-[11px] font-medium text-primary">это устройство</span> : null}
                        </p>
                      )}
                      <p className="mt-0.5 text-muted-foreground">
                        {device.browser} · {device.os}
                      </p>
                    </div>
                    <DeviceStatusBadge status={device.status} />
                  </div>
                  <div className="space-y-0.5 text-muted-foreground">
                    <p>Добавлено: {formatDateTime(device.enrolledAt)}</p>
                    <p>
                      Последняя проверка:{" "}
                      {device.lastVerifiedAt ? formatDateTime(device.lastVerifiedAt) : "ещё не использовалось"}
                    </p>
                    {device.revokedAt ? <p>Отозвано: {formatDateTime(device.revokedAt)}</p> : null}
                  </div>
                  {device.status !== "revoked" ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {editingId !== device.id ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => startRename(device)}
                        >
                          <Pencil /> Переименовать
                        </Button>
                      ) : null}
                      {device.status === "active" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void disable(device)}
                        >
                          {busy ? <Loader2 className="animate-spin" /> : <X />} Отключить автозапуск
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => setRevokeTarget(device)}
                      >
                        <Trash2 /> Отозвать
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {!loading && hasOtherActiveDevices ? (
          <p className="rounded-xl border border-border/80 bg-muted/30 p-3 text-[11px] leading-relaxed text-muted-foreground">
            Есть другие активные доверенные устройства. Если вы очищали данные сайта или удаляли профиль браузера, старая запись могла остаться
            в списке — отзовите её, если она больше не используется.
          </p>
        ) : null}

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Ключи устройства защищены от извлечения через Web Crypto API, но не защищают от вредоносного JavaScript на этом сайте или
          компрометации профиля браузера. При отзыве устройства его сохранённый ключ на сервере удаляется, а связанные сеансы завершаются.
        </p>
      </CardContent>

      <AlertDialog open={revokeTarget !== null} onOpenChange={(open) => (open ? null : !revoking && setRevokeTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Отозвать устройство «{revokeTarget?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Автоматическая разблокировка на этом устройстве будет запрещена. Связанные с ним сеансы, кроме текущего, завершатся. На
              устройстве потребуется снова войти и ввести мастер-пароль.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmRevoke();
              }}
              disabled={revoking}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {revoking ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {revoking ? "Отзываем…" : "Отозвать устройство"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
