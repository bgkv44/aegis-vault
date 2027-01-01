"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useVault } from "@/components/vault/vault-provider";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  MIN_MASTER_PASSWORD_LENGTH,
  MAX_MASTER_PASSWORD_LENGTH,
} from "@/lib/crypto/constants";
import {
  estimatePasswordEntropy,
  strengthFromEntropy,
} from "@/lib/crypto/password-generator";
import { unwrapVaultKeyWithRecovery, zeroize } from "@/lib/crypto/vault";
import { cn, formatDateTime } from "@/lib/utils";
import type { PendingRecoveryDTO, RecoveryRequestDTO } from "@/lib/types";

function PasswordStrengthHint({ password }: { password: string }) {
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
      <div className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={cn(
              "h-full flex-1 rounded-full bg-secondary transition-colors",
              step <= strength.score && colors[strength.level],
            )}
          />
        ))}
      </div>
      <span className="w-20 text-right text-[11px] font-semibold text-muted-foreground">
        {strength.label}
      </span>
    </div>
  );
}

export function usePendingRecovery(pollMs = 15_000) {
  const [data, setData] = React.useState<PendingRecoveryDTO | null>(null);
  const mountedRef = React.useRef(true);

  const refresh = React.useCallback(async () => {
    try {
      const result = await apiFetch<PendingRecoveryDTO>("/api/vault/recovery/pending");
      if (mountedRef.current) setData(result);
      return result;
    } catch {
      return null;
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, pollMs);
    const onFocus = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [pollMs, refresh]);

  return { data, refresh };
}

type Step = "notice" | "reauth" | "key" | "password" | "success" | "done";

export function RecoveryRequestForm({
  request,
  onRefresh,
  onCompleted,
}: {
  request: RecoveryRequestDTO;
  onRefresh: () => Promise<unknown> | void;
  onCompleted?: () => void;
}) {
  const vault = useVault();
  const [localRequest, setLocalRequest] = React.useState(request);
  const [step, setStep] = React.useState<Step>(
    request.status === "confirmed" ? "key" : "notice",
  );
  const [loginPassword, setLoginPassword] = React.useState("");
  const [recoveryKey, setRecoveryKey] = React.useState("");
  const [newMaster, setNewMaster] = React.useState("");
  const [confirmMaster, setConfirmMaster] = React.useState("");
  const [showNewMaster, setShowNewMaster] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const vaultKeyRef = React.useRef<Uint8Array | null>(null);
  const lastRequestIdRef = React.useRef(request.id);

  React.useEffect(() => {
    setLocalRequest(request);
    if (lastRequestIdRef.current !== request.id) {
      lastRequestIdRef.current = request.id;
      setStep(request.status === "confirmed" ? "key" : "notice");
      setError(null);
    }
  }, [request]);

  React.useEffect(() => {
    return () => {
      if (vaultKeyRef.current) {
        void zeroize(vaultKeyRef.current);
        vaultKeyRef.current = null;
      }
    };
  }, []);

  const expiresAt = new Date(localRequest.expiresAt);
  const expired = expiresAt.getTime() <= Date.now();

  const reject = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/vault/recovery/${localRequest.id}/cancel`, { method: "POST" });
      toast.success("Запрос на восстановление отклонён", {
        description: "Администратор увидит, что заявка отменена.",
      });
      setStep("done");
      await onRefresh();
    } catch (err) {
      setError(errorMessage(err));
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!loginPassword) {
      setError("Введите пароль входа, чтобы подтвердить, что это вы.");
      return;
    }
    setBusy(true);
    try {
      const pending = await apiFetch<PendingRecoveryDTO>("/api/vault/recovery/pending?issue=1");
      if (!pending.request || pending.request.id !== localRequest.id || !pending.request.token) {
        setError("Заявка недействительна или истекла. Попросите администратора создать новую.");
        await onRefresh();
        return;
      }
      const result = await apiFetch<{ request: RecoveryRequestDTO }>(
        `/api/vault/recovery/${localRequest.id}/confirm`,
        {
          method: "POST",
          body: { token: pending.request.token, loginPassword },
        },
      );
      setLoginPassword("");
      setLocalRequest(result.request);
      setStep("key");
      await onRefresh();
    } catch (err) {
      setError(errorMessage(err));
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const verifyKey = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const envelopes = vault.envelopes;
    if (!envelopes) {
      setError("Хранилище не загружено. Обновите страницу.");
      return;
    }
    if (!recoveryKey.trim()) {
      setError("Введите ключ восстановления.");
      return;
    }
    setBusy(true);
    let unwrapped: Uint8Array | null = null;
    try {
      unwrapped = await unwrapVaultKeyWithRecovery(
        envelopes.recovery,
        recoveryKey.trim(),
        envelopes.vaultId,
      );
      if (vaultKeyRef.current) await zeroize(vaultKeyRef.current);
      vaultKeyRef.current = unwrapped;
      unwrapped = null;
      setRecoveryKey("");
      setStep("password");
    } catch {
      setError("Ключ восстановления не подходит. Проверьте раскладку и контрольную сумму.");
    } finally {
      if (unwrapped) await zeroize(unwrapped);
      setBusy(false);
    }
  };

  const finish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const key = vaultKeyRef.current;
    if (!key) {
      setError("Сначала подтвердите ключ восстановления.");
      setStep("key");
      return;
    }
    if (newMaster.length < MIN_MASTER_PASSWORD_LENGTH) {
      setError(`Новый мастер-пароль должен быть не короче ${MIN_MASTER_PASSWORD_LENGTH} символов.`);
      return;
    }
    if (newMaster.length > MAX_MASTER_PASSWORD_LENGTH) {
      setError("Новый мастер-пароль слишком длинный.");
      return;
    }
    if (newMaster !== confirmMaster) {
      setError("Пароли не совпадают.");
      return;
    }
    const strength = strengthFromEntropy(estimatePasswordEntropy(newMaster));
    if (strength.level === "weak") {
      setError("Пароль слишком слабый. Используйте фразу длиннее или больше разных символов.");
      return;
    }
    setBusy(true);
    try {
      await vault.completeRecovery(localRequest.id, key, newMaster);
      // The provider now owns the Vault Key in memory. Do not zeroize it here.
      vaultKeyRef.current = null;
      setNewMaster("");
      setConfirmMaster("");
      setStep("success");
      toast.success("Доступ к хранилищу восстановлен", {
        description:
          "Ваш мастер-пароль обновлён. Остальные сессии завершены, доверенные устройства отозваны. Включите «Запомнить это устройство» снова после входа.",
        duration: 12_000,
      });
      await onRefresh();
      if (vault.status === "unlocked") onCompleted?.();
    } catch (err) {
      setError(errorMessage(err));
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  if (step === "success") {
    return (
      <div className="space-y-4" data-testid="recovery-success">
        <div className="flex items-start gap-3 rounded-xl border border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_10%,transparent)] p-4">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[var(--success)]" />
          <div className="text-sm leading-relaxed">
            <p className="font-semibold">Доступ к хранилищу восстановлен.</p>
            <p className="mt-1 text-muted-foreground">
              Ваш мастер-пароль обновлён. Остальные сессии завершены, доверенные устройства отозваны. Включите «Запомнить это устройство»
              снова после входа.
            </p>
          </div>
        </div>
        <Button className="w-full" onClick={() => onCompleted?.()}>
          Готово
        </Button>
      </div>
    );
  }

  if (step === "done") {
    return (
      <div className="space-y-3" data-testid="recovery-cancelled">
        <div className="flex items-start gap-3 rounded-xl bg-muted/60 p-4 text-sm">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p>Заявка на восстановление отменена. Зашифрованные данные не изменились.</p>
        </div>
        <Button variant="outline" className="w-full" onClick={() => onCompleted?.()}>
          Закрыть
        </Button>
      </div>
    );
  }

  if (expired) {
    return (
      <div className="space-y-4" data-testid="recovery-expired">
        <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <p>Срок действия заявки истёк. Попросите администратора инициировать восстановление снова.</p>
        </div>
        <Button variant="outline" className="w-full" onClick={() => void onRefresh()}>
          Проверить снова
        </Button>
      </div>
    );
  }

  if (step === "notice") {
    return (
      <div className="space-y-4" data-testid="recovery-notice">
        <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-accent/50 p-3.5 text-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0 space-y-1 leading-relaxed">
            <p className="font-semibold">Администратор инициировал восстановление доступа</p>
            <p className="text-muted-foreground">
              Инициатор: <strong className="text-foreground">{localRequest.initiatedBy.username ?? "администратор"}</strong>
            </p>
            <p className="text-muted-foreground">
              Создана: {formatDateTime(localRequest.createdAt)}
            </p>
            <p className="text-muted-foreground">
              Действует до: {formatDateTime(localRequest.expiresAt)}
            </p>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Продолжайте, только если вы сами просили о восстановлении. Понадобятся пароль входа и сохранённый ключ восстановления. Администратор не
          видит ваши пароли, ключ восстановления и содержимое хранилища.
        </p>
        {error ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="flex-1"
            disabled={busy}
            onClick={() => {
              setError(null);
              setStep("reauth");
            }}
          >
            <KeyRound /> Подтвердить и продолжить
          </Button>
          <Button type="button" variant="outline" className="flex-1" disabled={busy} onClick={() => void reject()}>
            <X /> Отклонить запрос
          </Button>
        </div>
      </div>
    );
  }

  if (step === "reauth") {
    return (
      <form onSubmit={confirm} className="space-y-4" noValidate data-testid="recovery-reauth">
        <div className="rounded-xl bg-muted/60 p-3.5 text-xs leading-relaxed text-muted-foreground">
          Подтвердите личность паролем входа. Он проверяется на сервере и не сохраняется. Мастер-пароль и ключ восстановления сюда вводить не нужно.
        </div>
        <Field label="Пароль входа" htmlFor="recovery-login-password" hint="Повторная проверка, не мастер-пароль">
          <Input
            id="recovery-login-password"
            type="password"
            value={loginPassword}
            onChange={(event) => setLoginPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus
            maxLength={256}
            className="font-mono"
            aria-invalid={Boolean(error)}
          />
        </Field>
        {error ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" className="flex-1" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
            {busy ? "Проверяем…" : "Подтвердить личность"}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setStep("notice")}>
            Назад
          </Button>
        </div>
        <button
          type="button"
          onClick={() => void reject()}
          disabled={busy}
          className="mx-auto block text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Отклонить запрос
        </button>
      </form>
    );
  }

  if (step === "key") {
    return (
      <form onSubmit={verifyKey} className="space-y-4" noValidate data-testid="recovery-key-step">
        <div className="flex items-start gap-2.5 rounded-xl bg-accent/60 p-3.5 text-sm text-accent-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p className="leading-relaxed">
            Введите сохранённый ключ восстановления. Проверка проходит только в этом браузере: ключ не отправляется на сервер.
          </p>
        </div>
        <Field label="Ключ восстановления" htmlFor="recovery-key" hint="14 групп по 4 символа">
          <Input
            id="recovery-key"
            value={recoveryKey}
            onChange={(event) => setRecoveryKey(event.target.value)}
            placeholder="XXXX-XXXX-XXXX-…"
            className="font-mono uppercase tracking-wide"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            aria-invalid={Boolean(error)}
          />
        </Field>
        {error ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
          {busy ? "Проверяем ключ…" : "Проверить ключ локально"}
        </Button>
        <button
          type="button"
          onClick={() => void reject()}
          disabled={busy}
          className="mx-auto block text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Отклонить запрос
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={finish} className="space-y-4" noValidate data-testid="recovery-password-step">
      <div className="flex items-start gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--success)_28%,transparent)] bg-[color-mix(in_srgb,var(--success)_9%,transparent)] p-3.5 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
        <p>Ключ восстановления подошёл. Ключ хранилища расшифрован локально и останется прежним — старые записи будут доступны.</p>
      </div>
      <Field label="Новый мастер-пароль" htmlFor="recovery-new-master" hint={`от ${MIN_MASTER_PASSWORD_LENGTH} символов`}>
        <div className="relative">
          <Input
            id="recovery-new-master"
            type={showNewMaster ? "text" : "password"}
            value={newMaster}
            onChange={(event) => setNewMaster(event.target.value)}
            placeholder={`Минимум ${MIN_MASTER_PASSWORD_LENGTH} символов`}
            className="pr-11 font-mono"
            autoComplete="new-password"
            autoFocus
            maxLength={MAX_MASTER_PASSWORD_LENGTH}
          />
          <button
            type="button"
            onClick={() => setShowNewMaster((value) => !value)}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
            aria-label={showNewMaster ? "Скрыть пароль" : "Показать пароль"}
          >
            {showNewMaster ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </Field>
      <PasswordStrengthHint password={newMaster} />
      <Field label="Повторите новый мастер-пароль" htmlFor="recovery-confirm-master">
        <Input
          id="recovery-confirm-master"
          type={showNewMaster ? "text" : "password"}
          value={confirmMaster}
          onChange={(event) => setConfirmMaster(event.target.value)}
          placeholder="Ещё раз"
          className="font-mono"
          autoComplete="new-password"
          maxLength={MAX_MASTER_PASSWORD_LENGTH}
        />
      </Field>
      {error ? (
        <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
        {busy ? "Сохраняем новый мастер-пароль…" : "Завершить восстановление"}
      </Button>
    </form>
  );
}

export function RecoveryRequestBanner() {
  const vault = useVault();
  const { data, refresh } = usePendingRecovery(15_000);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const request = data?.request ?? null;
  const announcedRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!request || request.status !== "pending") return;
    if (announcedRef.current === request.id) return;
    announcedRef.current = request.id;
    toast.info("Запрос на восстановление доступа", {
      description: `Инициатор: ${request.initiatedBy.username ?? "администратор"}. Откройте уведомление, чтобы подтвердить или отклонить.`,
      duration: 10_000,
    });
  }, [request]);

  if (!request) return null;

  const reject = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/vault/recovery/${request.id}/cancel`, { method: "POST" });
      toast.success("Запрос на восстановление отклонён");
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card className="mb-4 border-primary/30 bg-accent/40 shadow-[var(--shadow-soft)]" data-testid="recovery-banner">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheck className="size-4" />
            </span>
            <div className="min-w-0 text-sm">
              <p className="font-semibold">
                {request.status === "confirmed"
                  ? "Восстановление доступа подтверждено"
                  : "Администратор инициировал восстановление доступа"}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Инициатор: {request.initiatedBy.username ?? "администратор"} · действует до {formatDateTime(request.expiresAt)}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {request.status === "pending" ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void reject()}>
                Отклонить
              </Button>
            ) : null}
            <Button size="sm" onClick={() => setOpen(true)}>
              {request.status === "confirmed" ? "Продолжить" : "Открыть запрос"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : !busy && setOpen(false))}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Восстановление доступа к хранилищу</DialogTitle>
            <DialogDescription>
              Заявку создал администратор. Ключ восстановления, мастер-пароль и ключ хранилища не передаются ему и серверу.
            </DialogDescription>
          </DialogHeader>
          <div className="px-4 pb-5 sm:px-6">
            <RecoveryRequestForm
              request={request}
              onRefresh={refresh}
              onCompleted={() => setOpen(false)}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
