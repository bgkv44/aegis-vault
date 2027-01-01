"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertCircle, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/switch";
import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/client-api";
import { isTrustedDeviceSupported } from "@/lib/device-store";
import { useVault } from "@/components/vault/vault-provider";
import {
  RecoveryRequestForm,
  usePendingRecovery,
} from "@/components/vault/recovery-flow";

export function LockScreen() {
  const vault = useVault();
  const router = useRouter();
  const [masterPassword, setMasterPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [failures, setFailures] = React.useState(0);
  const [cooldownUntil, setCooldownUntil] = React.useState(0);
  const [now, setNow] = React.useState(Date.now());
  const [showForgot, setShowForgot] = React.useState(false);
  const [showMasterForm, setShowMasterForm] = React.useState(false);
  const [rememberDevice, setRememberDevice] = React.useState(false);
  const [deviceSupported, setDeviceSupported] = React.useState(false);

  const { data: recoveryData, refresh: refreshRecovery } = usePendingRecovery(10_000);
  const recoveryRequest = recoveryData?.request ?? null;

  React.useEffect(() => {
    setDeviceSupported(isTrustedDeviceSupported());
  }, []);

  React.useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || cooldownLeft > 0) return;
    if (!masterPassword) {
      setLocalError("Введите мастер-пароль");
      return;
    }
    setBusy(true);
    setLocalError(null);
    const shouldEnroll = rememberDevice && !vault.hasDeviceCredential;
    try {
      await vault.unlock(masterPassword);
      setMasterPassword("");
      if (shouldEnroll) {
        try {
          await vault.enrollCurrentDevice();
          toast.success("Автоматическая разблокировка включена для этого устройства");
        } catch (enrollError) {
          toast.warning("Хранилище разблокировано, но не удалось включить автоматическую разблокировку", {
            description: errorMessage(enrollError),
          });
        }
      }
    } catch (error) {
      const nextFailures = failures + 1;
      setFailures(nextFailures);
      if (nextFailures >= 3) {
        setCooldownUntil(Date.now() + 5000);
        setNow(Date.now());
      }
      setLocalError(error instanceof Error ? error.message : "Не удалось разблокировать хранилище");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await vault.lock("logout");
    } catch {
      // ignore; navigate to login anyway
    }
    try {
      await authClient.signOut();
    } catch {
      // ignore; navigate to login anyway
    }
    router.replace("/login");
    router.refresh();
  };

  if (vault.status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-4 py-16">
        <Skeleton className="mx-auto size-16 rounded-2xl" />
        <Skeleton className="mx-auto h-7 w-56" />
        <Skeleton className="mx-auto h-4 w-72" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  const showRecovery = recoveryRequest !== null && !showMasterForm;

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center justify-center py-4 sm:py-10 lg:py-14">
      <Card className="w-full overflow-hidden border-border/80 shadow-[var(--shadow-lift)] animate-rise">
        <div className="relative overflow-hidden bg-sidebar bg-sidebar-dots px-4 pb-5 pt-6 text-sidebar-foreground sm:px-8 sm:pb-6 sm:pt-7">
          <div className="pointer-events-none absolute -right-10 -top-14 size-44 rounded-full bg-sidebar-primary/15 blur-2xl" />
          <div className="relative flex items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-sidebar-primary/15 text-sidebar-primary ring-1 ring-sidebar-primary/25">
              <LockKeyhole className="size-6" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-sidebar-primary">Aegis Vault</p>
              <h1 className="mt-1 text-xl font-extrabold tracking-tight sm:text-2xl">
                {showRecovery ? "Восстановление доступа" : "Хранилище заблокировано"}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-sidebar-foreground/70">
                {showRecovery
                  ? `${vault.user.username}, подтвердите запрос администратора и задайте новый мастер-пароль.`
                  : `${vault.user.username}, введите мастер-пароль или используйте сохранённое устройство. Мастер-пароль не отправляется на сервер и проверяется только в этом браузере.`}
              </p>
            </div>
          </div>
        </div>

        <CardContent className="space-y-5 pt-5 sm:pt-6">
          {vault.status === "error" ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <p>{vault.error ?? "Не удалось загрузить хранилище"}</p>
              </div>
              <Button variant="outline" className="w-full" onClick={() => router.refresh()}>
                <RefreshCw /> Повторить
              </Button>
            </div>
          ) : showRecovery && recoveryRequest ? (
            <div className="space-y-4">
              <RecoveryRequestForm request={recoveryRequest} onRefresh={refreshRecovery} />
              <button
                type="button"
                onClick={() => {
                  setShowMasterForm(true);
                  setLocalError(null);
                }}
                className="mx-auto block text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Войти с мастер-паролем
              </button>
            </div>
          ) : showForgot ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl bg-accent/60 p-3.5 text-sm text-accent-foreground">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <div className="space-y-2 leading-relaxed">
                  <p className="font-semibold">Восстановление запускает администратор</p>
                  <p>
                    Попросите администратора инициировать восстановление доступа. После этого здесь появится запрос: подтвердите его паролем входа,
                    введите сохранённый ключ восстановления и задайте новый мастер-пароль.
                  </p>
                  <p>
                    Без ключа восстановления старые зашифрованные данные восстановить невозможно. Администратор не может увидеть ваши пароли или
                    содержимое хранилища.
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  setShowForgot(false);
                  setShowMasterForm(false);
                }}
              >
                Вернуться ко вводу мастер-пароля
              </Button>
            </div>
          ) : (
            <form onSubmit={handleUnlock} className="space-y-4" noValidate>
              {recoveryRequest ? (
                <button
                  type="button"
                  onClick={() => setShowMasterForm(false)}
                  className="flex w-full items-start gap-2.5 rounded-xl border border-primary/30 bg-accent/50 p-3 text-left text-xs leading-relaxed"
                >
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>
                    <strong className="block text-foreground">Есть запрос на восстановление доступа.</strong>
                    Нажмите, чтобы открыть его и подтвердить или отклонить.
                  </span>
                </button>
              ) : null}
              {vault.deviceAutoUnlockStatus === "checking" ? (
                <div className="flex items-center gap-2.5 rounded-xl bg-accent/60 p-3 text-xs leading-relaxed text-accent-foreground">
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                  <span>Проверяем это устройство…</span>
                </div>
              ) : vault.hasDeviceCredential ? (
                <div className="space-y-2 rounded-xl border border-primary/25 bg-accent/40 p-3 text-xs leading-relaxed">
                  <p className="flex items-start gap-2 text-foreground">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      <strong className="block">Автоматическая разблокировка включена для этого устройства.</strong>
                      {vault.deviceAutoUnlockStatus === "failed"
                        ? "Не удалось разблокировать автоматически. Введите мастер-пароль или повторите попытку."
                        : "Этот браузер может открыть хранилище без мастер-пароля."}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void vault.tryDeviceAutoUnlock()}
                    className="font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-50"
                  >
                    Разблокировать с помощью этого устройства
                  </button>
                </div>
              ) : null}
              <Field label="Мастер-пароль" htmlFor="master-password">
                <div className="relative">
                  <Input
                    id="master-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    autoFocus
                    value={masterPassword}
                    onChange={(event) => setMasterPassword(event.target.value)}
                    placeholder="Введите мастер-пароль"
                    className="pr-11 font-mono"
                    aria-invalid={Boolean(localError)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </Field>
              {!vault.hasDeviceCredential ? (
                <div className="space-y-2.5 rounded-xl border border-border/80 bg-muted/30 p-3.5">
                  <label className="flex cursor-pointer items-start gap-3">
                    <Checkbox
                      id="lock-remember-device"
                      checked={rememberDevice}
                      disabled={!deviceSupported || busy}
                      onCheckedChange={(value) => setRememberDevice(value === true)}
                      className="mt-0.5"
                    />
                    <span className="space-y-1">
                      <span className="block text-xs font-bold">Запомнить это устройство</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">
                        Хранилище будет автоматически разблокироваться после следующего входа в аккаунт на этом устройстве. Мастер-пароль остаётся
                        активным и может использоваться на других устройствах.
                      </span>
                    </span>
                  </label>
                  {!deviceSupported ? (
                    <p className="text-xs text-muted-foreground">Этот браузер не поддерживает локальное хранение ключей устройства.</p>
                  ) : rememberDevice ? (
                    <p className="text-xs text-muted-foreground">После разблокировки устройство будет сохранено.</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">Требуется мастер-пароль.</p>
                  )}
                </div>
              ) : null}
              {localError ? (
                <p className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
                  <AlertCircle className="size-4 shrink-0" /> {localError}
                  {cooldownLeft > 0 ? ` Повторите через ${cooldownLeft} с.` : ""}
                </p>
              ) : null}
              <Button type="submit" size="lg" className="w-full" disabled={busy || cooldownLeft > 0}>
                {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
                {busy ? "Проверяем ключ…" : cooldownLeft > 0 ? `Подождите ${cooldownLeft} с` : "Разблокировать"}
              </Button>
              <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setShowForgot(true);
                    setLocalError(null);
                  }}
                  className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Забыли мастер-пароль?
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  <LogOut className="size-3.5" /> Выйти из аккаунта
                </button>
              </div>
              <div className="flex items-start gap-2.5 rounded-xl bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <p>
                  Автоблокировка через {vault.autoLockMinutes} {vault.autoLockMinutes === 1 ? "минуту" : "мин"} бездействия. После обновления страницы хранилище
                  блокируется; на сохранённом устройстве оно откроется автоматически.
                </p>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
