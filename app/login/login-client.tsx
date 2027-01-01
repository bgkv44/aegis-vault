"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Loader2,
  LockKeyhole,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Logo, LogoMark } from "@/components/layout/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { authClient } from "@/lib/auth-client";
import { apiFetch, errorMessage } from "@/lib/client-api";

const loginSchema = z.object({
  username: z.string().trim().min(1, "Введите имя пользователя").max(64),
  password: z.string().min(1, "Введите пароль").max(256),
});
type LoginValues = z.infer<typeof loginSchema>;

const NOTICES: Record<string, { tone: "success" | "error" | "info"; text: string }> = {
  activated: { tone: "success", text: "Аккаунт активирован. Войдите с установленным паролем." },
  reset: { tone: "success", text: "Пароль входа изменён. Войдите с новым паролем." },
  blocked: { tone: "error", text: "Аккаунт заблокирован администратором. Обратитесь к владельцу сервера." },
  pending: { tone: "info", text: "Аккаунт ещё не активирован. Откройте одноразовую ссылку-приглашение." },
  expired: { tone: "info", text: "Сессия истекла. Войдите снова." },
};

const FEATURES = [
  { icon: LockKeyhole, title: "Шифрование в браузере", text: "Мастер-пароль и открытые данные не покидают ваше устройство." },
  { icon: KeyRound, title: "Envelope-архитектура", text: "Отдельный ключ хранилища под защитой Argon2id и XChaCha20-Poly1305." },
  { icon: ShieldCheck, title: "Ноль доступа у сервера", text: "База хранит только шифротекст. Восстановление — только по вашему ключу." },
];

export function LoginClient({ noticeKey }: { noticeKey: string | null }) {
  const router = useRouter();
  const notice = noticeKey ? NOTICES[noticeKey] : undefined;
  const [step, setStep] = React.useState<"credentials" | "twoFactor">("credentials");
  const [showPassword, setShowPassword] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const [totpCode, setTotpCode] = React.useState("");
  const [useBackupCode, setUseBackupCode] = React.useState(false);
  const [twoFactorBusy, setTwoFactorBusy] = React.useState(false);
  const [twoFactorError, setTwoFactorError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "" },
  });

  const goToApp = () => {
    router.replace("/dashboard");
    router.refresh();
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await apiFetch<{ twoFactorRequired: boolean }>("/api/auth/login", {
        body: { username: values.username.trim(), password: values.password },
      });
      if (result.twoFactorRequired) {
        setStep("twoFactor");
        setTotpCode("");
        setTwoFactorError(null);
        return;
      }
      goToApp();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  const handlePasskey = async () => {
    if (passkeyBusy) return;
    setPasskeyBusy(true);
    setFormError(null);
    try {
      const result = await authClient.signIn.passkey();
      if (result?.error) {
        setFormError(result.error.message ?? "Не удалось войти с помощью passkey");
        return;
      }
      goToApp();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleTwoFactor = async (event: React.FormEvent) => {
    event.preventDefault();
    if (twoFactorBusy) return;
    const code = totpCode.trim();
    if (!code) {
      setTwoFactorError(useBackupCode ? "Введите резервный код" : "Введите 6-значный код");
      return;
    }
    setTwoFactorBusy(true);
    setTwoFactorError(null);
    try {
      const result = useBackupCode
        ? await authClient.twoFactor.verifyBackupCode({ code })
        : await authClient.twoFactor.verifyTotp({ code });
      if (result.error) {
        setTwoFactorError(result.error.message ?? "Неверный код подтверждения");
        return;
      }
      goToApp();
    } catch (error) {
      setTwoFactorError(errorMessage(error));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh grid-cols-1 bg-background lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-sidebar text-sidebar-foreground lg:flex lg:flex-col lg:justify-between">
        <div className="bg-sidebar-dots absolute inset-0 opacity-70" aria-hidden="true" />
        <div className="pointer-events-none absolute -left-24 top-1/3 size-[420px] rounded-full bg-sidebar-primary/10 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-24 right-0 size-[360px] rounded-full bg-[#f3c57d]/10 blur-3xl" aria-hidden="true" />
        <div className="relative p-10 xl:p-14">
          <Logo className="text-sidebar-foreground" />
        </div>
        <div className="relative px-10 xl:px-14">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-sidebar-primary">Персональное хранилище секретов</p>
          <h1 className="mt-4 max-w-xl text-4xl font-extrabold leading-[1.08] tracking-tight xl:text-5xl">
            Ваши пароли.
            <br />
            <span className="text-sidebar-primary">Только ваши.</span>
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-sidebar-foreground/70">
            Закрытое хранилище для паролей, заметок, API-ключей и конфигураций. Без публичной регистрации и без доступа администратора к содержимому.
          </p>
          <div className="mt-10 space-y-5">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <div key={feature.title} className="flex items-start gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sidebar-accent text-sidebar-primary ring-1 ring-sidebar-border">
                    <Icon className="size-[18px]" />
                  </div>
                  <div>
                    <p className="text-sm font-bold">{feature.title}</p>
                    <p className="mt-0.5 max-w-sm text-[13px] leading-relaxed text-sidebar-foreground/60">{feature.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="relative flex items-center gap-2 px-10 pb-10 text-xs text-sidebar-foreground/45 xl:px-14">
          <ShieldCheck className="size-3.5" /> Argon2id · XChaCha20-Poly1305 · Zero-knowledge
        </div>
      </aside>

      {/* Form panel */}
      <main className="relative flex min-h-dvh flex-col bg-background">
        <div className="bg-dots pointer-events-none absolute inset-0 opacity-[0.35]" aria-hidden="true" />
        <div className="pt-safe relative flex items-center justify-between px-4 py-4 sm:px-8 sm:py-5">
          <div className="flex items-center gap-2.5 text-foreground lg:hidden">
            <LogoMark className="size-8 text-primary" />
            <span className="text-[15px] font-extrabold tracking-tight">Aegis Vault</span>
          </div>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>

        <div className="relative flex flex-1 items-center justify-center px-4 pb-10 pt-2 sm:px-8 sm:pb-12">
          <div className="w-full max-w-[420px] animate-rise">
            {step === "credentials" ? (
              <>
                <div className="mb-7">
                  <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
                    <LockKeyhole className="size-6" />
                  </div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary">Вход в хранилище</p>
                  <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">С возвращением</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    Введите имя пользователя и пароль входа. Мастер-пароль потребуется отдельно — после входа.
                  </p>
                </div>

                {notice ? (
                  <div
                    className={
                      notice.tone === "success"
                        ? "mb-5 flex items-start gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] p-3.5 text-sm text-foreground"
                        : notice.tone === "error"
                          ? "mb-5 flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm text-foreground"
                          : "mb-5 flex items-start gap-2.5 rounded-xl border border-border bg-secondary/60 p-3.5 text-sm text-foreground"
                    }
                    role="status"
                  >
                    {notice.tone === "success" ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
                    ) : (
                      <AlertCircle className={notice.tone === "error" ? "mt-0.5 size-4 shrink-0 text-destructive" : "mt-0.5 size-4 shrink-0 text-primary"} />
                    )}
                    <span>{notice.text}</span>
                  </div>
                ) : null}

                <form onSubmit={onSubmit} className="space-y-4" noValidate>
                  <Field label="Имя пользователя" htmlFor="username" error={errors.username?.message}>
                    <div className="relative">
                      <UserRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="Например, admin"
                        className="h-11 pl-9"
                        aria-invalid={Boolean(errors.username)}
                        {...register("username")}
                      />
                    </div>
                  </Field>
                  <Field label="Пароль входа" htmlFor="password" error={errors.password?.message}>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Пароль входа"
                        className="h-11 pr-11"
                        aria-invalid={Boolean(errors.password)}
                        {...register("password")}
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

                  {formError ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive" role="alert">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" />
                      <span>{formError}</span>
                    </div>
                  ) : null}

                  <Button type="submit" size="lg" className="mt-2 w-full" disabled={isSubmitting || passkeyBusy}>
                    {isSubmitting ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
                    {isSubmitting ? "Проверяем…" : "Войти"}
                  </Button>
                </form>

                <div className="my-5 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  <span className="h-px flex-1 bg-border" /> или <span className="h-px flex-1 bg-border" />
                </div>

                <Button type="button" variant="outline" size="lg" className="w-full" onClick={() => void handlePasskey()} disabled={passkeyBusy || isSubmitting}>
                  {passkeyBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />}
                  {passkeyBusy ? "Ожидаем подтверждение…" : "Войти с помощью passkey"}
                </Button>

                <div className="mt-8 space-y-2 rounded-xl border border-border/70 bg-card/60 p-4 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-semibold text-foreground">Как получить доступ?</p>
                  <p>
                    Публичной регистрации нет. Аккаунт создаёт администратор и передаёт одноразовую ссылку-приглашение. Она открывается на странице{" "}
                    <Link href="/invite" className="font-semibold text-primary underline underline-offset-2">
                      активации
                    </Link>
                    .
                  </p>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setStep("credentials");
                    setTwoFactorError(null);
                  }}
                  className="mb-6 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ArrowLeft className="size-3.5" /> Назад
                </button>
                <div className="mb-7">
                  <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground ring-1 ring-[color-mix(in_srgb,var(--warning)_25%,transparent)]">
                    <ShieldCheck className="size-6" />
                  </div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary">Двухфакторная аутентификация</p>
                  <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Подтвердите вход</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {useBackupCode
                      ? "Введите один из сохранённых резервных кодов. Он сработает один раз."
                      : `Введите 6-значный код из приложения-аутентификатора для пользователя ${getValues("username") || ""}.`}
                  </p>
                </div>
                <form onSubmit={handleTwoFactor} className="space-y-4" noValidate>
                  <Field label={useBackupCode ? "Резервный код" : "Код из приложения"} htmlFor="totp-code">
                    <Input
                      id="totp-code"
                      value={totpCode}
                      onChange={(event) => setTotpCode(useBackupCode ? event.target.value : event.target.value.replace(/\D/g, "").slice(0, 6))}
                      inputMode={useBackupCode ? "text" : "numeric"}
                      autoComplete="one-time-code"
                      autoFocus
                      placeholder={useBackupCode ? "XXXXX-XXXXX" : "000000"}
                      className="h-12 text-center font-mono text-lg tracking-[0.35em]"
                    />
                  </Field>
                  {twoFactorError ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive" role="alert">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" />
                      <span>{twoFactorError}</span>
                    </div>
                  ) : null}
                  <Button type="submit" size="lg" className="w-full" disabled={twoFactorBusy}>
                    {twoFactorBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
                    {twoFactorBusy ? "Проверяем код…" : "Подтвердить и войти"}
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setUseBackupCode((value) => !value);
                      setTotpCode("");
                      setTwoFactorError(null);
                    }}
                    className="mx-auto block text-xs font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {useBackupCode ? "Использовать код из приложения" : "Использовать резервный код"}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>

        <footer className="safe-bottom relative px-4 pb-6 text-center text-[11px] text-muted-foreground sm:px-8">
          Aegis Vault · сквозное шифрование в браузере · без сторонней аналитики
        </footer>
      </main>
    </div>
  );
}
