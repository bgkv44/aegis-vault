"use client";

import * as React from "react";
import { Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { generateTotpCode, normalizeTotpOptions, totpCounter, totpSecondsRemaining } from "@/lib/totp";

type CopyHandler = (value: string, label: string, secret?: boolean) => void;

export function TotpCodeView({
  secret,
  algorithm,
  digits,
  period,
  onCopy,
}: {
  secret: string;
  algorithm?: unknown;
  digits?: unknown;
  period?: unknown;
  onCopy: CopyHandler;
}) {
  const options = React.useMemo(
    () => normalizeTotpOptions({ algorithm, digits, period }),
    [algorithm, digits, period],
  );
  const [now, setNow] = React.useState<number | null>(null);
  const [result, setResult] = React.useState<{
    counter: number;
    code: string;
    error: string | null;
  } | null>(null);

  React.useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const counter = now === null ? null : totpCounter(now, options.period);

  React.useEffect(() => {
    if (counter === null) return;
    let cancelled = false;
    setResult(null);
    generateTotpCode({
      secret,
      algorithm: options.algorithm,
      digits: options.digits,
      period: options.period,
      timestamp: counter * options.period * 1000,
    })
      .then((code) => {
        if (!cancelled) setResult({ counter, code, error: null });
      })
      .catch(() => {
        if (!cancelled) {
          setResult({
            counter,
            code: "",
            error: "Не удалось построить код. Проверьте секрет и параметры TOTP.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [counter, secret, options]);

  const current = result && result.counter === counter ? result : null;
  const code = current?.code ?? "";
  const error = current?.error ?? null;
  const loading = now === null || (!current && !error);
  const remaining = now === null ? options.period : totpSecondsRemaining(now, options.period);
  const progress = Math.max(0, Math.min(100, (remaining / options.period) * 100));

  return (
    <div
      data-testid="totp-code-view"
      className="rounded-xl border border-border/80 bg-card p-4 shadow-[var(--shadow-soft)]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">Текущий код</p>
          {loading ? (
            <p className="mt-1 flex items-center gap-2 font-mono text-2xl text-muted-foreground">
              <Loader2 className="size-5 animate-spin" /> Готовим код…
            </p>
          ) : error ? (
            <p className="mt-1 max-w-md text-sm font-medium text-destructive" role="alert">
              {error}
            </p>
          ) : (
            <p
              data-testid="totp-code"
              className="mt-1 font-mono text-3xl font-bold tracking-[0.2em]"
              aria-live="polite"
            >
              {code}
            </p>
          )}
        </div>
        {!error ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onCopy(code, "TOTP-код", true)}
            disabled={!code}
            className="shrink-0"
          >
            <Copy /> Копировать код
          </Button>
        ) : null}
      </div>

      {!error ? (
        <>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span data-testid="totp-timer">Следующий код через {remaining} с</span>
            <span>Код создаётся в браузере. Секрет не отправляется на сервер.</span>
          </div>
        </>
      ) : null}
    </div>
  );
}
