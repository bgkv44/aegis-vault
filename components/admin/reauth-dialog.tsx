"use client";

import * as React from "react";
import { AlertCircle, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/client-api";

export function ReauthDialog({
  open,
  title,
  description,
  confirmLabel = "Подтвердить",
  destructive = false,
  passwordLabel = "Пароль администратора",
  passwordHint = "Повторная проверка полномочий",
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  passwordLabel?: string;
  passwordHint?: string;
  onClose: () => void;
  onConfirm: (adminPassword: string) => Promise<void>;
}) {
  const [password, setPassword] = React.useState("");
  const [visible, setVisible] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setPassword("");
      setVisible(false);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setError(`Введите ${passwordLabel.toLowerCase()}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(password);
      setPassword("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? null : !busy && onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <form id="reauth-form" onSubmit={submit} className="space-y-3 pt-2" noValidate>
          <Field label={passwordLabel} htmlFor="reauth-admin-password" hint={passwordHint}>
            <div className="relative">
              <Input
                id="reauth-admin-password"
                type={visible ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Ваш пароль входа"
                autoComplete="current-password"
                autoFocus
                className="pr-10 font-mono"
                aria-invalid={Boolean(error)}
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
          </Field>
          {error ? (
            <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
              <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          ) : null}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Пароль проверяется на сервере и не сохраняется. Не более 5 попыток за 5 минут.
          </p>
        </form>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
          <Button type="submit" form="reauth-form" disabled={busy} variant={destructive ? "destructive" : "default"}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
            {busy ? "Проверяем…" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
