"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Loader2,
  LockKeyhole,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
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
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { useVault } from "@/components/vault/vault-provider";
import { RecoveryKeyDialog } from "@/components/vault/recovery-key-dialog";
import { TrustedDevicesCard } from "@/components/vault/trusted-devices-card";
import { authClient } from "@/lib/auth-client";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { MIN_LOGIN_PASSWORD_LENGTH, MIN_MASTER_PASSWORD_LENGTH } from "@/lib/crypto/constants";
import { copySecret } from "@/lib/clipboard";
import { cn, formatDateTime } from "@/lib/utils";

type PasskeyItem = {
  id: string;
  name: string;
  deviceType: string | null;
  backedUp: boolean | null;
  createdAt: string | null;
  aaguid: string | null;
};

type AuthErrorLike = { message?: string } | null | undefined;

function authErrorText(error: AuthErrorLike, fallback: string): string {
  const message = error?.message;
  if (!message) return fallback;
  if (/invalid password/i.test(message)) return "Неверный пароль входа";
  if (/password.*(too short|at least)/i.test(message)) return "Пароль слишком короткий";
  return message;
}

function SecretInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoComplete: string;
}) {
  const [visible, setVisible] = React.useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="pr-10 font-mono"
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
        aria-label={visible ? "Скрыть пароль" : "Показать пароль"}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function LoginPasswordCard() {
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [loginPassword, setLoginPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!current) return setError("Введите текущий пароль входа");
    if (next.length < MIN_LOGIN_PASSWORD_LENGTH) return setError(`Новый пароль должен быть не короче ${MIN_LOGIN_PASSWORD_LENGTH} символов`);
    if (next !== confirm) return setError("Новые пароли не совпадают");
    if (next === current) return setError("Новый пароль должен отличаться от текущего");
    setBusy(true);
    try {
      const result = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (result.error) {
        setError(authErrorText(result.error, "Не удалось изменить пароль входа"));
        return;
      }
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.success("Пароль входа изменён", { description: "Остальные сеансы завершены. Текущая сессия сохранена." });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <LockKeyhole className="size-5" />
          </span>
          <div>
            <CardTitle>Пароль входа</CardTitle>
            <CardDescription className="mt-1">Защищает вход на сайт. Хранится на сервере только в виде Argon2id-хеша.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3.5" noValidate>
          <Field label="Текущий пароль входа" htmlFor="login-current">
            <SecretInput id="login-current" value={current} onChange={setCurrent} placeholder="Текущий пароль" autoComplete="current-password" />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Новый пароль входа" htmlFor="login-new" hint={`от ${MIN_LOGIN_PASSWORD_LENGTH} символов`}>
              <SecretInput id="login-new" value={next} onChange={setNext} placeholder="Новый пароль" autoComplete="new-password" />
            </Field>
            <Field label="Повторите новый пароль" htmlFor="login-confirm">
              <SecretInput id="login-confirm" value={confirm} onChange={setConfirm} placeholder="Ещё раз" autoComplete="new-password" />
            </Field>
          </div>
          {error ? (
            <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
              <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] leading-relaxed text-muted-foreground">После смены все другие сеансы будут завершены. Мастер-пароль хранилища не изменится.</p>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
              {busy ? "Меняем…" : "Изменить пароль входа"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function MasterPasswordCard() {
  const vault = useVault();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [loginPassword, setLoginPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!current) return setError("Введите текущий мастер-пароль");
    if (next.length < MIN_MASTER_PASSWORD_LENGTH) return setError(`Новый мастер-пароль должен быть не короче ${MIN_MASTER_PASSWORD_LENGTH} символов`);
    if (next !== confirm) return setError("Новые мастер-пароли не совпадают");
    if (next === current) return setError("Новый мастер-пароль должен отличаться от текущего");
    if (!loginPassword) return setError("Введите пароль входа для подтверждения действия");
    setBusy(true);
    try {
      await vault.changeMasterPassword(current, next, loginPassword);
      setCurrent("");
      setNext("");
      setConfirm("");
      setLoginPassword("");
      toast.success("Мастер-пароль изменён", {
        description: "Ключ хранилища перешифрован новым мастер-паролем. Ключ восстановления продолжает действовать.",
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
            <KeyRound className="size-5" />
          </span>
          <div>
            <CardTitle>Мастер-пароль хранилища</CardTitle>
            <CardDescription className="mt-1">
              Из него в браузере выводится ключ для расшифровки ключа хранилища. На сервер мастер-пароль не отправляется.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3.5" noValidate>
          <Field label="Текущий мастер-пароль" htmlFor="master-current">
            <SecretInput id="master-current" value={current} onChange={setCurrent} placeholder="Текущий мастер-пароль" autoComplete="current-password" />
          </Field>
          <Field label="Пароль входа" htmlFor="master-login-password" hint="Повторная проверка на сервере">
            <SecretInput id="master-login-password" value={loginPassword} onChange={setLoginPassword} placeholder="Пароль входа в аккаунт" autoComplete="current-password" />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Новый мастер-пароль" htmlFor="master-new" hint={`от ${MIN_MASTER_PASSWORD_LENGTH} символов`}>
              <SecretInput id="master-new" value={next} onChange={setNext} placeholder="Новый мастер-пароль" autoComplete="new-password" />
            </Field>
            <Field label="Повторите новый мастер-пароль" htmlFor="master-confirm">
              <SecretInput id="master-confirm" value={confirm} onChange={setConfirm} placeholder="Ещё раз" autoComplete="new-password" />
            </Field>
          </div>
          {error ? (
            <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
              <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Данные не перешифровываются: меняется только обёртка ключа хранилища. Запомните новый пароль — восстановить его можно ключом восстановления.
            </p>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
              {busy ? "Перешифровываем…" : "Изменить мастер-пароль"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function RecoveryKeyCard() {
  const vault = useVault();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [newKey, setNewKey] = React.useState<string | null>(null);

  const rotate = async (loginPassword: string) => {
    const key = await vault.rotateRecoveryKey(loginPassword);
    setConfirmOpen(false);
    setNewKey(key);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <RefreshCw className="size-5" />
          </span>
          <div>
            <CardTitle>Ключ восстановления</CardTitle>
            <CardDescription className="mt-1">
              Резервный ключ шифрует копию ключа хранилища. Только он позволяет восстановить доступ, если вы забыли мастер-пароль.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
          <div className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-4 text-[var(--success)]" />
            <span className="font-semibold">Ключ восстановления настроен</span>
          </div>
          <Badge variant="outline" className="font-mono normal-case tracking-normal">
            {vault.envelopes?.recovery.kdf ?? "hkdf-sha256"}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground">
            При создании ключа восстановления старый ключ перестаёт работать. Новый ключ показывается один раз. Администратор не может восстановить или
            заменить его.
          </p>
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => setConfirmOpen(true)}>
            <RefreshCw /> Создать новый ключ
          </Button>
        </div>
      </CardContent>

      <ReauthDialog
        open={confirmOpen}
        title="Создать новый ключ восстановления?"
        description="Текущий ключ восстановления сразу перестанет подходить. Новый ключ нужно будет сохранить — без него восстановление при забытом мастер-пароле станет невозможным."
        confirmLabel="Создать новый ключ"
        passwordLabel="Пароль входа"
        passwordHint="Повторная проверка перед заменой ключа восстановления"
        onClose={() => setConfirmOpen(false)}
        onConfirm={rotate}
      />

      <RecoveryKeyDialog
        open={newKey !== null}
        recoveryKey={newKey ?? ""}
        onClose={() => setNewKey(null)}
        title="Новый ключ восстановления"
        description="Старый ключ больше не действует. Сохраните этот ключ в надёжном месте — он показывается только один раз."
      />
    </Card>
  );
}

function TwoFactorCard({ initialEnabled }: { initialEnabled: boolean }) {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState(initialEnabled);
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [setup, setSetup] = React.useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = React.useState("");
  const [verifyBusy, setVerifyBusy] = React.useState(false);
  const [verifyError, setVerifyError] = React.useState<string | null>(null);

  const [disableOpen, setDisableOpen] = React.useState(false);
  const [disablePassword, setDisablePassword] = React.useState("");
  const [disableError, setDisableError] = React.useState<string | null>(null);
  const [disableBusy, setDisableBusy] = React.useState(false);

  React.useEffect(() => {
    setEnabled(initialEnabled);
  }, [initialEnabled]);

  const beginEnable = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!password) return setError("Введите пароль входа для подтверждения");
    setBusy(true);
    try {
      const result = await authClient.twoFactor.enable({ password });
      if (result.error) {
        setError(authErrorText(result.error, "Не удалось начать настройку 2FA"));
        return;
      }
      const data = result.data as { totpURI?: string; backupCodes?: string[] } | null;
      if (!data?.totpURI || !data.backupCodes) {
        setError("Сервер не вернул параметры TOTP");
        return;
      }
      setSetup({ totpURI: data.totpURI, backupCodes: data.backupCodes });
      setCode("");
      setVerifyError(null);
      setPassword("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmEnable = async (event: React.FormEvent) => {
    event.preventDefault();
    if (verifyBusy) return;
    setVerifyError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setVerifyError("Введите 6-значный код из приложения");
      return;
    }
    setVerifyBusy(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code: code.trim() });
      if (result.error) {
        setVerifyError(authErrorText(result.error, "Неверный код подтверждения"));
        return;
      }
      setSetup(null);
      setEnabled(true);
      setCode("");
      toast.success("Двухфакторная аутентификация включена");
      router.refresh();
    } catch (err) {
      setVerifyError(errorMessage(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const confirmDisable = async () => {
    if (disableBusy) return;
    setDisableError(null);
    if (!disablePassword) {
      setDisableError("Введите пароль входа");
      return;
    }
    setDisableBusy(true);
    try {
      const result = await authClient.twoFactor.disable({ password: disablePassword });
      if (result.error) {
        setDisableError(authErrorText(result.error, "Не удалось отключить 2FA"));
        return;
      }
      setDisableOpen(false);
      setDisablePassword("");
      setEnabled(false);
      toast.success("Двухфакторная аутентификация отключена");
      router.refresh();
    } catch (err) {
      setDisableError(errorMessage(err));
    } finally {
      setDisableBusy(false);
    }
  };

  const secret = React.useMemo(() => {
    if (!setup) return "";
    try {
      return new URL(setup.totpURI).searchParams.get("secret") ?? "";
    } catch {
      return "";
    }
  }, [setup]);

  const copySetup = async (value: string, label: string) => {
    const ok = await copySecret(value, {
      clearAfterMs: 180_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) toast.success(`${label} скопированы`, { description: "Буфер обмена очистится через 3 минуты." });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
              <Smartphone className="size-5" />
            </span>
            <div>
              <CardTitle>Двухфакторная аутентификация (TOTP)</CardTitle>
              <CardDescription className="mt-1">Дополнительный 6-значный код из Google Authenticator, Aegis, 1Password или другого TOTP-приложения.</CardDescription>
            </div>
          </div>
          <Badge variant={enabled ? "success" : "warning"}>{enabled ? "Включена" : "Выключена"}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!enabled && !setup ? (
          <form onSubmit={beginEnable} className="space-y-3.5" noValidate>
            <Field label="Подтвердите паролем входа" htmlFor="tfa-password">
              <SecretInput id="tfa-password" value={password} onChange={setPassword} placeholder="Пароль входа" autoComplete="current-password" />
            </Field>
            {error ? (
              <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
                <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
              </p>
            ) : null}
            <Button type="submit" disabled={busy} className="w-full sm:w-auto">
              {busy ? <Loader2 className="animate-spin" /> : <QrCode />}
              {busy ? "Готовим TOTP…" : "Настроить 2FA"}
            </Button>
          </form>
        ) : null}

        {setup ? (
          <div className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
              <div className="mx-auto w-fit rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-border sm:mx-0">
                <QRCodeSVG value={setup.totpURI} size={172} marginSize={0} level="M" />
              </div>
              <div className="space-y-3 text-sm">
                <p className="font-bold">1. Отсканируйте QR-код в приложении-аутентификаторе</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Если камера недоступна, введите секрет вручную. QR-код содержит данные только для TOTP и не покидает страницу.
                </p>
                {secret ? (
                  <div className="rounded-xl border border-border bg-muted/40 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Секретный ключ</p>
                    <p className="mt-1 break-all font-mono text-[13px] font-semibold tracking-wide">{secret}</p>
                    <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void copySetup(secret, "Секретный ключ")}>
                      <Copy /> Копировать
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_8%,transparent)] p-4">
              <p className="text-sm font-bold">2. Сохраните резервные коды</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Каждый код работает один раз и нужен, если вы потеряете доступ к приложению. Они показываются только сейчас.
              </p>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-card p-3 font-mono text-xs sm:grid-cols-3">
                {setup.backupCodes.map((backupCode) => (
                  <span key={backupCode} className="select-all rounded bg-muted/50 px-1.5 py-1 text-center">
                    {backupCode}
                  </span>
                ))}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => void copySetup(setup.backupCodes.join("\n"), "Резервные коды")}>
                <Copy /> Копировать все коды
              </Button>
            </div>

            <form onSubmit={confirmEnable} className="space-y-3" noValidate>
              <p className="text-sm font-bold">3. Введите код из приложения</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  className="h-11 flex-1 text-center font-mono text-lg tracking-[0.35em]"
                  aria-label="Код из приложения"
                />
                <Button type="submit" size="lg" disabled={verifyBusy}>
                  {verifyBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
                  {verifyBusy ? "Проверяем…" : "Подтвердить и включить"}
                </Button>
              </div>
              {verifyError ? (
                <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" /> {verifyError}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSetup(null);
                  setCode("");
                  setVerifyError(null);
                }}
                className="text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Отменить настройку
              </button>
            </form>
          </div>
        ) : null}

        {enabled ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--success)_28%,transparent)] bg-[color-mix(in_srgb,var(--success)_9%,transparent)] p-3.5 text-sm">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
              <p className="leading-relaxed text-foreground/90">
                При входе после пароля сервер запросит 6-значный код. Резервные коды, выданные при настройке, работают вместо кода приложения.
              </p>
            </div>
            <Button variant="outline" className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive" onClick={() => setDisableOpen(true)}>
              <ShieldOff /> Отключить 2FA
            </Button>
          </div>
        ) : null}
      </CardContent>

      <AlertDialog
        open={disableOpen}
        onOpenChange={(open) => {
          setDisableOpen(open);
          if (!open) {
            setDisablePassword("");
            setDisableError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Отключить двухфакторную аутентификацию?</AlertDialogTitle>
            <AlertDialogDescription>
              Вход будет защищён только паролем и passkey. Подтвердите действие паролем входа.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3 pt-1">
            <Field label="Пароль входа" htmlFor="tfa-disable-password">
              <SecretInput id="tfa-disable-password" value={disablePassword} onChange={setDisablePassword} placeholder="Пароль входа" autoComplete="current-password" />
            </Field>
            {disableError ? (
              <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
                <AlertCircle className="mt-0.5 size-4 shrink-0" /> {disableError}
              </p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disableBusy}>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmDisable();
              }}
              disabled={disableBusy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {disableBusy ? <Loader2 className="animate-spin" /> : <ShieldOff />}
              {disableBusy ? "Отключаем…" : "Отключить 2FA"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function PasskeysCard() {
  const router = useRouter();
  const [passkeys, setPasskeys] = React.useState<PasskeyItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<PasskeyItem | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const result = await apiFetch<{ passkeys: PasskeyItem[] }>("/api/account/passkeys");
      setPasskeys(result.passkeys);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const addPasskey = async () => {
    if (adding) return;
    setAdding(true);
    setActionError(null);
    try {
      const result = await authClient.passkey.addPasskey({ name: name.trim() || "Passkey" });
      if (result && "error" in result && result.error) {
        setActionError(result.error.message ?? "Не удалось добавить passkey");
        return;
      }
      setName("");
      await load();
      toast.success("Passkey добавлен", { description: "Теперь им можно войти на странице входа." });
      router.refresh();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/account/passkeys/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      setDeleteTarget(null);
      await load();
      toast.success("Passkey удалён");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <Fingerprint className="size-5" />
          </span>
          <div>
            <CardTitle>Passkeys (WebAuthn)</CardTitle>
            <CardDescription className="mt-1">
              Вход по отпечатку пальца, лицу или PIN устройства. Приватный ключ остаётся на устройстве и не передаётся серверу.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm">
            <span className="flex items-center gap-2 text-destructive">
              <AlertCircle className="size-4 shrink-0" /> {loadError}
            </span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Повторить
            </Button>
          </div>
        ) : loading ? (
          <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Загружаем passkeys…
          </div>
        ) : passkeys.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs leading-relaxed text-muted-foreground">
            Passkeys пока не добавлены. Добавьте passkey, чтобы входить без пароля входа — например, с помощью Windows Hello, Touch ID или аппаратного ключа.
          </div>
        ) : (
          <ul className="space-y-2">
            {passkeys.map((passkey) => (
              <li key={passkey.id} className="flex flex-col gap-2 rounded-xl border border-border/80 bg-muted/25 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card text-primary ring-1 ring-border">
                    <Fingerprint className="size-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{passkey.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>{passkey.createdAt ? `Добавлен ${formatDateTime(passkey.createdAt)}` : "Дата не указана"}</span>
                      {passkey.backedUp ? <Badge variant="success" className="px-1.5 py-0 text-[9px]">синхронизируется</Badge> : null}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeleteTarget(passkey)}
                  className="self-start text-muted-foreground hover:text-destructive sm:self-auto"
                >
                  <Trash2 /> Удалить
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-2 border-t border-border/70 pt-4 sm:flex-row">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 60))}
            placeholder="Название passkey, например «Ноутбук»"
            aria-label="Название нового passkey"
            maxLength={60}
          />
          <Button type="button" onClick={() => void addPasskey()} disabled={adding} className="shrink-0">
            {adding ? <Loader2 className="animate-spin" /> : <Fingerprint />}
            {adding ? "Ждём устройство…" : "Добавить passkey"}
          </Button>
        </div>
        {actionError ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {actionError}
          </p>
        ) : null}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Для passkey нужен HTTPS (или localhost) и поддержка WebAuthn в браузере. Passkey можно использовать на странице входа вместе с паролем входа и TOTP.
        </p>
      </CardContent>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? null : setDeleteTarget(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить passkey «{deleteTarget?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Войти с этого устройства или ключа по данному passkey больше не получится. Остальные способы входа останутся доступны.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmDelete();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {deleting ? "Удаляем…" : "Удалить passkey"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function SecurityClient({ initialTwoFactorEnabled }: { initialTwoFactorEnabled: boolean }) {
  const vault = useVault();
  const router = useRouter();

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Защита аккаунта"
        title="Безопасность"
        description="Пароль входа, мастер-пароль хранилища, ключ восстановления, доверенные устройства, двухфакторная аутентификация и passkeys."
        actions={
          <Button variant="outline" onClick={() => router.push("/sessions")}>
            <MonitorSmartphone /> Мои сеансы
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)]">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <LockKeyhole className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Автоблокировка</p>
            <p className="text-sm font-bold">{vault.autoLockMinutes} мин бездействия</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)]">
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", vault.user.twoFactorEnabled || initialTwoFactorEnabled ? "bg-secondary text-[var(--success)]" : "bg-secondary text-warning")}>
            <ShieldCheck className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Двухфакторная защита</p>
            <p className="text-sm font-bold">{vault.user.twoFactorEnabled || initialTwoFactorEnabled ? "2FA включена" : "Рекомендуется включить"}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)]">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <KeyRound className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Шифрование данных</p>
            <p className="text-sm font-bold">XChaCha20-Poly1305</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <LoginPasswordCard />
          <MasterPasswordCard />
          <RecoveryKeyCard />
        </div>
        <div className="space-y-5">
          <TwoFactorCard initialEnabled={initialTwoFactorEnabled || vault.user.twoFactorEnabled} />
          <TrustedDevicesCard />
          <PasskeysCard />
          <Card>
            <CardContent className="flex items-start gap-3 p-5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sidebar text-sidebar-primary">
                <ShieldCheck className="size-5" />
              </span>
              <div className="text-xs leading-relaxed text-muted-foreground">
                <p className="text-sm font-bold text-foreground">Как устроена защита</p>
                <p className="mt-1">
                  Пароль входа проверяется на сервере (Argon2id) и не участвует в шифровании. Мастер-пароль преобразуется в ключ Argon2id в браузере и
                  расшифровывает случайный 256-битный ключ хранилища. Все записи и заметки шифруются этим ключом с уникальным nonce и привязкой AAD.
                </p>
                <Link href="/security" className="mt-2 inline-flex items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline">
                  Подробнее в документации <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
