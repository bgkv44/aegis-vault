"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Logo, LogoMark } from "@/components/layout/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Checkbox } from "@/components/ui/switch";
import { RecoveryKeyDialog } from "@/components/vault/recovery-key-dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { CATEGORY_PRESETS } from "@/lib/category-presets";
import { dataAad, MIN_LOGIN_PASSWORD_LENGTH, MIN_MASTER_PASSWORD_LENGTH } from "@/lib/crypto/constants";
import { createDeviceIdentity, signDeviceChallenge } from "@/lib/crypto/device";
import {
  computeVaultKeyVerifier,
  encryptJson,
  generateRecoveryKey,
  generateVaultKey,
  wrapVaultKey,
  wrapVaultKeyWithRecovery,
  zeroize,
} from "@/lib/crypto/vault";
import {
  deleteDeviceCredential,
  getDeviceCredential,
  isTrustedDeviceSupported,
  saveDeviceCredential,
} from "@/lib/device-store";
import { describeUserAgent } from "@/lib/user-agent";
import { estimatePasswordEntropy, strengthFromEntropy } from "@/lib/crypto/password-generator";
import { formatDateTime } from "@/lib/utils";
import type { CategoryPayload, DeviceEnvelopeDTO } from "@/lib/types";

type InvitationInfo = {
  valid: boolean;
  purpose?: "activate" | "reset";
  username?: string;
  userId?: string;
  expiresAt?: string;
};

function StrengthBar({ password }: { password: string }) {
  if (!password) return null;
  const strength = strengthFromEntropy(estimatePasswordEntropy(password));
  const colors: Record<string, string> = {
    weak: "bg-destructive",
    fair: "bg-warning",
    good: "bg-primary/70",
    strong: "bg-primary",
  };
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-1.5 flex-1 gap-1">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className={`h-full flex-1 rounded-full transition-colors ${step <= strength.score ? colors[strength.level] : "bg-secondary"}`} />
        ))}
      </div>
      <span className="w-24 text-right text-[11px] font-semibold text-muted-foreground">{strength.label}</span>
    </div>
  );
}

function PasswordInput({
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
        className="pr-11 font-mono"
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

export function InviteClient({ token }: { token: string }) {
  const router = useRouter();
  const [info, setInfo] = React.useState<InvitationInfo | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const [loginPassword, setLoginPassword] = React.useState("");
  const [confirmLogin, setConfirmLogin] = React.useState("");
  const [masterPassword, setMasterPassword] = React.useState("");
  const [confirmMaster, setConfirmMaster] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [busyLabel, setBusyLabel] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [recoveryKey, setRecoveryKey] = React.useState<string | null>(null);
  const [rememberDevice, setRememberDevice] = React.useState(false);
  const [deviceSupported, setDeviceSupported] = React.useState(false);
  const [done, setDone] = React.useState(false);

  React.useEffect(() => {
    setDeviceSupported(isTrustedDeviceSupported());
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    apiFetch<InvitationInfo>(`/api/invitation/${encodeURIComponent(token)}`)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const finishActivation = () => {
    router.replace("/login?activated=1");
    router.refresh();
  };

  const handleActivate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !info?.userId) return;
    setError(null);
    if (loginPassword.length < MIN_LOGIN_PASSWORD_LENGTH) {
      setError(`Пароль входа должен быть не короче ${MIN_LOGIN_PASSWORD_LENGTH} символов`);
      return;
    }
    if (loginPassword !== confirmLogin) {
      setError("Пароли входа не совпадают");
      return;
    }
    if (masterPassword.length < MIN_MASTER_PASSWORD_LENGTH) {
      setError(`Мастер-пароль должен быть не короче ${MIN_MASTER_PASSWORD_LENGTH} символов`);
      return;
    }
    if (masterPassword !== confirmMaster) {
      setError("Мастер-пароли не совпадают");
      return;
    }
    if (masterPassword === loginPassword) {
      setError("Мастер-пароль должен отличаться от пароля входа");
      return;
    }
    if (rememberDevice && !deviceSupported) {
      setError("Этот браузер не поддерживает автоматическую разблокировку. Снимите галочку «Запомнить это устройство».");
      return;
    }

    setBusy(true);
    let vaultKey: Uint8Array | null = null;
    let deviceSavedForUser = false;
    try {
      setBusyLabel("Генерируем ключ хранилища…");
      const vaultId = crypto.randomUUID();
      vaultKey = await generateVaultKey();

      setBusyLabel("Выводим ключ из мастер-пароля (Argon2id)…");
      const masterEnvelope = await wrapVaultKey(vaultKey, masterPassword, vaultId);

      setBusyLabel("Создаём ключ восстановления…");
      const newRecoveryKey = await generateRecoveryKey();
      const recoveryEnvelope = await wrapVaultKeyWithRecovery(vaultKey, newRecoveryKey, vaultId);
      const keyVerifier = await computeVaultKeyVerifier(vaultKey, vaultId);

      setBusyLabel("Шифруем стартовые категории…");
      const defaultCategories: Array<{ id: string; payload: { ciphertext: string; nonce: string; cryptoVersion: "v1" } }> = [];
      for (const preset of CATEGORY_PRESETS) {
        const id = crypto.randomUUID();
        const payload: CategoryPayload = {
          name: preset.name,
          icon: preset.icon,
          color: preset.color,
          description: preset.description,
        };
        const blob = await encryptJson(payload, vaultKey, dataAad("category", info.userId, id));
        defaultCategories.push({ id, payload: blob });
      }

      let trustedDevice:
        | {
            deviceId: string;
            name: string;
            publicKey: string;
            algorithm: "ECDSA-P256-SHA256";
            envelope: DeviceEnvelopeDTO;
          }
        | undefined;

      if (rememberDevice) {
        setBusyLabel("Регистрируем это устройство…");
        const profile = describeUserAgent(typeof navigator === "undefined" ? null : navigator.userAgent);
        const identity = await createDeviceIdentity({
          userId: info.userId,
          vaultId,
          keyVersion: 1,
          vaultKey,
          name: profile.title,
        });
        await saveDeviceCredential({
          userId: info.userId,
          deviceId: identity.deviceId,
          vaultId,
          name: identity.name,
          publicKey: identity.publicKey,
          signingKey: identity.signingKey,
          unlockKey: identity.unlockKey,
          createdAt: new Date().toISOString(),
        });
        deviceSavedForUser = true;
        const stored = await getDeviceCredential(info.userId);
        if (!stored || stored.deviceId !== identity.deviceId || !stored.signingKey || !stored.unlockKey) {
          throw new Error("Не удалось сохранить ключ устройства в этом браузере");
        }
        await signDeviceChallenge(stored.signingKey, "aegis-device-key-check");
        trustedDevice = {
          deviceId: identity.deviceId,
          name: identity.name,
          publicKey: identity.publicKey,
          algorithm: identity.algorithm,
          envelope: identity.envelope,
        };
      }

      setBusyLabel("Сохраняем зашифрованное хранилище…");
      const response = await apiFetch<{ ok: true; username: string; trustedDeviceEnrolled?: boolean }>(
        "/api/activation/complete",
        {
          body: {
            token,
            loginPassword,
            vaultId,
            masterEnvelope,
            recoveryEnvelope,
            keyVerifier,
            defaultCategories,
            ...(trustedDevice ? { trustedDevice } : {}),
          },
        },
      );
      if (rememberDevice && !response.trustedDeviceEnrolled) {
        throw new Error("Сервер не подтвердил регистрацию устройства");
      }
      deviceSavedForUser = false;

      setLoginPassword("");
      setConfirmLogin("");
      setMasterPassword("");
      setConfirmMaster("");
      setRecoveryKey(newRecoveryKey);
    } catch (err) {
      if (deviceSavedForUser && info?.userId) {
        await deleteDeviceCredential(info.userId).catch(() => {});
      }
      setError(errorMessage(err));
    } finally {
      if (vaultKey) await zeroize(vaultKey);
      setBusy(false);
      setBusyLabel("");
    }
  };

  const handleReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (loginPassword.length < MIN_LOGIN_PASSWORD_LENGTH) {
      setError(`Пароль входа должен быть не короче ${MIN_LOGIN_PASSWORD_LENGTH} символов`);
      return;
    }
    if (loginPassword !== confirmLogin) {
      setError("Пароли не совпадают");
      return;
    }
    setBusy(true);
    try {
      await apiFetch<{ ok: true }>("/api/activation/reset", { body: { token, loginPassword } });
      setLoginPassword("");
      setConfirmLogin("");
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-dvh bg-background">
      <div className="bg-dots pointer-events-none absolute inset-0 opacity-30" aria-hidden="true" />
      <header className="pt-safe relative flex items-center justify-between px-4 py-4 sm:px-8 sm:py-5">
        <Link href="/login" className="text-foreground">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>

      <main className="relative mx-auto w-full max-w-xl px-4 pb-12 pt-2 sm:px-8 sm:pb-16">
        {!info && !loadError ? (
          <Card>
            <CardContent className="space-y-4 py-8">
              <Skeleton className="size-12 rounded-2xl" />
              <Skeleton className="h-7 w-56" />
              <Skeleton className="h-4 w-80 max-w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </CardContent>
          </Card>
        ) : loadError ? (
          <Card>
            <CardContent className="py-10 text-center">
              <AlertCircle className="mx-auto mb-3 size-8 text-destructive" />
              <h1 className="text-xl font-bold">Не удалось проверить ссылку</h1>
              <p className="mt-2 text-sm text-muted-foreground">{loadError}</p>
              <Button variant="outline" className="mt-5" onClick={() => router.refresh()}>
                Повторить
              </Button>
            </CardContent>
          </Card>
        ) : !info?.valid ? (
          <Card>
            <CardContent className="py-10 text-center">
              <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <ShieldAlert className="size-6" />
              </div>
              <h1 className="text-xl font-bold">Ссылка недействительна или истекла</h1>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
                Одноразовая ссылка уже использована, срок её действия истёк или она создана заново. Запросите новую ссылку у администратора.
              </p>
              <Link
                href="/login"
                className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-secondary/70"
              >
                <ArrowLeft className="size-4" /> Ко входу
              </Link>
            </CardContent>
          </Card>
        ) : done ? (
          <Card>
            <CardContent className="py-10 text-center">
              <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--success)]">
                <CheckCircle2 className="size-6" />
              </div>
              <h1 className="text-xl font-bold">Пароль входа изменён</h1>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
                Все активные сеансы аккаунта завершены. Мастер-пароль и зашифрованные данные не изменились — войдите с новым паролем входа.
              </p>
              <Button className="mt-6" onClick={() => router.replace("/login?reset=1")}>
                Перейти ко входу
              </Button>
            </CardContent>
          </Card>
        ) : info.purpose === "reset" ? (
          <Card className="animate-rise overflow-hidden">
            <div className="bg-sidebar bg-sidebar-dots px-4 py-6 text-sidebar-foreground sm:px-8 sm:py-7">
              <div className="flex items-start gap-4">
                <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-sidebar-primary/15 text-sidebar-primary ring-1 ring-sidebar-primary/25">
                  <KeyRound className="size-6" />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-sidebar-primary">Сброс пароля входа</p>
                  <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Новый пароль для {info.username}</h1>
                  <p className="mt-1.5 text-sm leading-relaxed text-sidebar-foreground/70">
                    Мастер-пароль хранилища не меняется. После сброса все активные сеансы будут завершены.
                  </p>
                </div>
              </div>
            </div>
            <CardContent className="space-y-4 pt-6">
              <form onSubmit={handleReset} className="space-y-4" noValidate>
                <Field label="Новый пароль входа" htmlFor="reset-login" hint={`Минимум ${MIN_LOGIN_PASSWORD_LENGTH} символов`}>
                  <PasswordInput
                    id="reset-login"
                    value={loginPassword}
                    onChange={setLoginPassword}
                    placeholder="Новый пароль входа"
                    autoComplete="new-password"
                  />
                </Field>
                <StrengthBar password={loginPassword} />
                <Field label="Повторите пароль" htmlFor="reset-confirm">
                  <PasswordInput
                    id="reset-confirm"
                    value={confirmLogin}
                    onChange={setConfirmLogin}
                    placeholder="Ещё раз"
                    autoComplete="new-password"
                  />
                </Field>
                {error ? (
                  <div className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive" role="alert">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                ) : null}
                <Button type="submit" size="lg" className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
                  {busy ? "Сохраняем…" : "Установить новый пароль"}
                </Button>
              </form>
              <p className="text-center text-xs text-muted-foreground">Ссылка действует до {formatDateTime(info.expiresAt)} и работает один раз.</p>
            </CardContent>
          </Card>
        ) : (
          <Card className="animate-rise overflow-hidden">
            <div className="relative overflow-hidden bg-sidebar bg-sidebar-dots px-4 py-6 text-sidebar-foreground sm:px-8 sm:py-7">
              <div className="pointer-events-none absolute -right-14 -top-16 size-48 rounded-full bg-sidebar-primary/15 blur-2xl" />
              <div className="relative flex items-start gap-4">
                <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-sidebar-primary/15 text-sidebar-primary ring-1 ring-sidebar-primary/25">
                  <Sparkles className="size-6" />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-sidebar-primary">Активация аккаунта</p>
                  <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Добро пожаловать, {info.username}</h1>
                  <p className="mt-1.5 text-sm leading-relaxed text-sidebar-foreground/70">
                    Придумайте два разных пароля: пароль входа на сайт и мастер-пароль для шифрования хранилища.
                  </p>
                </div>
              </div>
            </div>
            <CardContent className="space-y-5 pt-6">
              <div className="flex items-start gap-2.5 rounded-xl bg-accent/60 p-3.5 text-xs leading-relaxed text-accent-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                <p>
                  Мастер-пароль не отправляется на сервер и не может быть восстановлен администратором. В конце мы покажем ключ восстановления — сохраните его
                  в надёжном месте.
                </p>
              </div>
              <form onSubmit={handleActivate} className="space-y-5" noValidate>
                <div className="space-y-3">
                  <div>
                    <p className="text-sm font-bold">1. Пароль входа</p>
                    <p className="text-xs text-muted-foreground">Используется только для входа на сайт.</p>
                  </div>
                  <Field label="Пароль входа" htmlFor="login-password" hint={`Минимум ${MIN_LOGIN_PASSWORD_LENGTH} символов`}>
                    <PasswordInput
                      id="login-password"
                      value={loginPassword}
                      onChange={setLoginPassword}
                      placeholder="Пароль входа"
                      autoComplete="new-password"
                    />
                  </Field>
                  <StrengthBar password={loginPassword} />
                  <Field label="Повторите пароль входа" htmlFor="login-password-confirm">
                    <PasswordInput
                      id="login-password-confirm"
                      value={confirmLogin}
                      onChange={setConfirmLogin}
                      placeholder="Ещё раз"
                      autoComplete="new-password"
                    />
                  </Field>
                </div>

                <div className="h-px bg-border" />

                <div className="space-y-3">
                  <div>
                    <p className="text-sm font-bold">2. Мастер-пароль хранилища</p>
                    <p className="text-xs text-muted-foreground">Из него в браузере выводится ключ шифрования. Сервер его не получает.</p>
                  </div>
                  <Field label="Мастер-пароль" htmlFor="master-password" hint={`Минимум ${MIN_MASTER_PASSWORD_LENGTH} символов`}>
                    <PasswordInput
                      id="master-password"
                      value={masterPassword}
                      onChange={setMasterPassword}
                      placeholder="Мастер-пароль"
                      autoComplete="new-password"
                    />
                  </Field>
                  <StrengthBar password={masterPassword} />
                  <Field label="Повторите мастер-пароль" htmlFor="master-password-confirm">
                    <PasswordInput
                      id="master-password-confirm"
                      value={confirmMaster}
                      onChange={setConfirmMaster}
                      placeholder="Ещё раз"
                      autoComplete="new-password"
                    />
                  </Field>
                  <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] p-3 text-xs leading-relaxed text-foreground/90">
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                    <p>
                      Запомните мастер-пароль. Если вы его забудете, доступ восстановит только ключ восстановления, который будет показан на следующем шаге.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-border/80 bg-muted/30 p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <Checkbox
                      id="remember-device"
                      checked={rememberDevice}
                      disabled={!deviceSupported || busy}
                      onCheckedChange={(value) => setRememberDevice(value === true)}
                      className="mt-0.5"
                    />
                    <span className="space-y-1">
                      <span className="block text-sm font-bold">Запомнить это устройство</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">
                        Хранилище будет автоматически разблокироваться после следующего входа в аккаунт на этом устройстве. Мастер-пароль остаётся
                        активным и может использоваться на других устройствах.
                      </span>
                    </span>
                  </label>
                  {!deviceSupported ? (
                    <p className="text-xs text-muted-foreground">
                      Этот браузер не поддерживает локальное хранение ключей устройства. Мастер-пароль потребуется при каждом входе.
                    </p>
                  ) : rememberDevice ? (
                    <p className="text-xs font-semibold text-primary">После создания хранилища автоматическая разблокировка будет включена для этого устройства.</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">Требуется мастер-пароль.</p>
                  )}
                </div>

                {error ? (
                  <div className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive" role="alert">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                ) : null}

                <Button type="submit" size="lg" className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
                  {busy ? busyLabel || "Создаём хранилище…" : "Создать зашифрованное хранилище"}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Ссылка действует до {formatDateTime(info.expiresAt)} и работает один раз.
                </p>
              </form>
            </CardContent>
          </Card>
        )}

        <div className="mt-6 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
          <LogoMark className="size-4 text-primary" /> Argon2id · XChaCha20-Poly1305 · ключи не покидают браузер
        </div>
      </main>

      <RecoveryKeyDialog
        open={recoveryKey !== null}
        recoveryKey={recoveryKey ?? ""}
        onClose={finishActivation}
        title="Ваш ключ восстановления"
        description="Он нужен, если вы забудете мастер-пароль. Сервер не хранит этот ключ в открытом виде и не сможет его восстановить."
      />
    </div>
  );
}
