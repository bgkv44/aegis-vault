"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Clock, LockKeyhole, RefreshCw, Save, Settings2, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import type { PolicyDTO } from "@/lib/types";

type FormState = {
  vaultAutoLockMinutes: string;
  loginMaxAttempts: string;
  loginWindowMinutes: string;
  loginLockMinutes: string;
};

const FIELDS: Array<{
  key: keyof FormState;
  label: string;
  hint: string;
  description: string;
  min: number;
  max: number;
}> = [
  {
    key: "vaultAutoLockMinutes",
    label: "Автоблокировка хранилища",
    hint: "1–240 минут",
    description: "Через сколько минут бездействия браузер очищает ключ хранилища и показывает экран блокировки. Применяется при следующей синхронизации.",
    min: 1,
    max: 240,
  },
  {
    key: "loginMaxAttempts",
    label: "Попыток входа до блокировки",
    hint: "3–20 попыток",
    description: "Количество неудачных попыток входа в пределах окна, после которого аккаунт временно блокируется.",
    min: 3,
    max: 20,
  },
  {
    key: "loginWindowMinutes",
    label: "Окно подсчёта попыток",
    hint: "1–120 минут",
    description: "Промежуток времени, в течение которого учитываются неудачные попытки входа.",
    min: 1,
    max: 120,
  },
  {
    key: "loginLockMinutes",
    label: "Длительность блокировки входа",
    hint: "1–240 минут",
    description: "На сколько минут блокируется вход в аккаунт после превышения лимита попыток.",
    min: 1,
    max: 240,
  },
];

export default function AdminSettingsPage() {
  const [form, setForm] = React.useState<FormState>({
    vaultAutoLockMinutes: "15",
    loginMaxAttempts: "5",
    loginWindowMinutes: "15",
    loginLockMinutes: "15",
  });
  const [saved, setSaved] = React.useState<PolicyDTO | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [reauthOpen, setReauthOpen] = React.useState(false);

  const applyPolicy = React.useCallback((policy: PolicyDTO) => {
    setSaved(policy);
    setForm({
      vaultAutoLockMinutes: String(policy.vaultAutoLockMinutes),
      loginMaxAttempts: String(policy.loginMaxAttempts),
      loginWindowMinutes: String(policy.loginWindowMinutes),
      loginLockMinutes: String(policy.loginLockMinutes),
    });
  }, []);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<{ policy: PolicyDTO }>("/api/admin/policy");
      applyPolicy(result.policy);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [applyPolicy]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const parsed = React.useMemo(() => {
    const result: Partial<PolicyDTO> = {};
    for (const field of FIELDS) {
      const value = Number(form[field.key]);
      if (!Number.isInteger(value) || value < field.min || value > field.max) return null;
      result[field.key] = value;
    }
    return result as PolicyDTO;
  }, [form]);

  const dirty = React.useMemo(() => {
    if (!saved) return false;
    return (
      Number(form.vaultAutoLockMinutes) !== saved.vaultAutoLockMinutes ||
      Number(form.loginMaxAttempts) !== saved.loginMaxAttempts ||
      Number(form.loginWindowMinutes) !== saved.loginWindowMinutes ||
      Number(form.loginLockMinutes) !== saved.loginLockMinutes
    );
  }, [form, saved]);

  const requestSave = () => {
    setFormError(null);
    if (!parsed) {
      setFormError("Проверьте значения: все поля должны быть целыми числами в указанных диапазонах");
      return;
    }
    setReauthOpen(true);
  };

  const handleSave = async (adminPassword: string) => {
    if (!parsed) throw new Error("Некорректные значения политики");
    const result = await apiFetch<{ policy: PolicyDTO }>("/api/admin/policy", {
      method: "PUT",
      body: { ...parsed, adminPassword },
    });
    applyPolicy(result.policy);
    setReauthOpen(false);
    toast.success("Политика безопасности сохранена", { description: "Новые параметры применены на сервере." });
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Политики безопасности"
        description="Общие ограничения для всех пользователей: автоблокировка хранилища и защита входа от перебора паролей. Изменения требуют подтверждения паролем администратора."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      {loading && !saved ? (
        <Skeleton className="h-96 w-full rounded-2xl" />
      ) : error && !saved ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="size-7 text-destructive" />
            <p className="text-sm font-semibold">{error}</p>
            <Button variant="outline" onClick={() => void load()}>
              Повторить
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader>
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                  <Settings2 className="size-5" />
                </span>
                <div>
                  <CardTitle>Параметры защиты</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Значения применяются ко всем новым и активным сессиям согласно логике сервера.</p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {FIELDS.map((field) => (
                <div key={field.key} className="rounded-xl border border-border/70 bg-muted/25 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`policy-${field.key}`} className="text-sm font-bold">
                        {field.label}
                      </label>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{field.description}</p>
                    </div>
                    <div className="w-full shrink-0 sm:w-32">
                      <Input
                        id={`policy-${field.key}`}
                        type="number"
                        inputMode="numeric"
                        min={field.min}
                        max={field.max}
                        step={1}
                        value={form[field.key]}
                        onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                        className="text-center font-mono font-bold"
                        aria-label={field.label}
                      />
                      <p className="mt-1 text-center text-[10px] text-muted-foreground">{field.hint}</p>
                    </div>
                  </div>
                </div>
              ))}

              {formError ? (
                <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive" role="alert">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {formError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
                <p className="text-[11px] text-muted-foreground">
                  {dirty ? "Есть несохранённые изменения." : "Все изменения сохранены."}
                </p>
                <div className="flex items-center gap-2">
                  {dirty && saved ? (
                    <Button variant="outline" onClick={() => applyPolicy(saved)}>
                      Отменить
                    </Button>
                  ) : null}
                  <Button onClick={requestSave} disabled={!dirty || loading}>
                    <Save /> Сохранить политику
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Текущие значения</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 pt-0">
                {saved ? (
                  <>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3 text-sm">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Clock className="size-4" /> Автоблокировка
                      </span>
                      <span className="font-bold">{saved.vaultAutoLockMinutes} мин</span>
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3 text-sm">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <LockKeyhole className="size-4" /> Попыток входа
                      </span>
                      <span className="font-bold">{saved.loginMaxAttempts}</span>
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3 text-sm">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <ShieldCheck className="size-4" /> Окно подсчёта
                      </span>
                      <span className="font-bold">{saved.loginWindowMinutes} мин</span>
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3 text-sm">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <LockKeyhole className="size-4" /> Блокировка входа
                      </span>
                      <span className="font-bold">{saved.loginLockMinutes} мин</span>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-start gap-3 p-5 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-bold text-foreground">Что ещё защищает вход</p>
                  <ul className="mt-2 list-disc space-y-1.5 pl-4">
                    <li>Общий лимит запросов входа по IP: 30 попыток за 15 минут через Redis.</li>
                    <li>Блокировка по аккаунту после неудачных попыток; при недоступности Redis вход отклоняется.</li>
                    <li>Пароль входа хранится только как Argon2id-хеш; мастер-пароль на сервер не передаётся.</li>
                    <li>Сессия живёт ограниченное время и обновляется с ротацией; выход завершает её на сервере.</li>
                  </ul>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      <ReauthDialog
        open={reauthOpen}
        title="Сохранить политику безопасности?"
        description={
          <>
            Новые ограничения начнут действовать для всех пользователей: автоблокировка {form.vaultAutoLockMinutes} мин, {form.loginMaxAttempts} попыток входа за{" "}
            {form.loginWindowMinutes} мин, блокировка на {form.loginLockMinutes} мин.
          </>
        }
        confirmLabel="Сохранить политику"
        onClose={() => setReauthOpen(false)}
        onConfirm={handleSave}
      />
    </div>
  );
}
