"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertCircle, Copy, Dices, KeyRound, LockKeyhole, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { copySecret } from "@/lib/clipboard";
import {
  DEFAULT_PASSPHRASE_OPTIONS,
  DEFAULT_PASSWORD_OPTIONS,
  estimatePassphraseEntropy,
  estimatePasswordOptionsEntropy,
  generatePassphrase,
  generatePassword,
  strengthFromEntropy,
  type PassphraseOptions,
  type PasswordOptions,
} from "@/lib/crypto/password-generator";
import { cn, pluralRu } from "@/lib/utils";

const SEPARATORS: Record<string, string> = {
  dash: "-",
  underscore: "_",
  space: " ",
  dot: ".",
  none: "",
};

function Slider({
  id,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const percent = ((value - min) / (max - min)) * 100;
  return (
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="h-2 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-[var(--primary)] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      style={{ background: `linear-gradient(to right, var(--primary) ${percent}%, var(--secondary) ${percent}%)` }}
    />
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
      <label htmlFor={id} className="cursor-pointer">
        <span className="block text-sm font-semibold">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span> : null}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

export default function GeneratorPage() {
  const [tab, setTab] = React.useState<"password" | "passphrase">("password");
  const [passwordOptions, setPasswordOptions] = React.useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const [passphraseOptions, setPassphraseOptions] = React.useState<PassphraseOptions>(DEFAULT_PASSPHRASE_OPTIONS);
  const [separatorKey, setSeparatorKey] = React.useState("dash");
  const [result, setResult] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const regenerate = React.useCallback(
    (nextTab = tab, nextPassword = passwordOptions, nextPassphrase = passphraseOptions) => {
      try {
        if (nextTab === "password") {
          setResult(generatePassword(nextPassword));
        } else {
          setResult(generatePassphrase(nextPassphrase));
        }
        setError(null);
        setCopied(false);
      } catch (err) {
        setResult("");
        setError(err instanceof Error ? err.message : "Не удалось сгенерировать значение");
      }
    },
    [tab, passwordOptions, passphraseOptions],
  );

  React.useEffect(() => {
    regenerate("password", passwordOptions, passphraseOptions);
    // Generate once on mount; later changes call regenerate explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updatePassword = (patch: Partial<PasswordOptions>) => {
    const next = { ...passwordOptions, ...patch };
    setPasswordOptions(next);
    regenerate("password", next, passphraseOptions);
  };

  const toggleClass = (key: "lowercase" | "uppercase" | "digits" | "symbols", checked: boolean) => {
    const enabledCount = (["lowercase", "uppercase", "digits", "symbols"] as const).filter((name) => passwordOptions[name]).length;
    if (!checked && enabledCount <= 1) {
      toast.error("Должен остаться хотя бы один набор символов");
      return;
    }
    updatePassword({ [key]: checked });
  };

  const updatePassphrase = (patch: Partial<PassphraseOptions>) => {
    const next = { ...passphraseOptions, ...patch };
    setPassphraseOptions(next);
    regenerate("passphrase", passwordOptions, next);
  };

  const handleCopy = async () => {
    if (!result) return;
    const ok = await copySecret(result, {
      clearAfterMs: 30_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) {
      setCopied(true);
      toast.success("Скопировано", { description: "Буфер обмена очистится через 30 секунд." });
    } else {
      toast.error("Не удалось скопировать");
    }
  };

  const entropy = tab === "password" ? estimatePasswordOptionsEntropy(passwordOptions) : estimatePassphraseEntropy(passphraseOptions);
  const strength = strengthFromEntropy(entropy);
  const strengthColor: Record<string, string> = {
    weak: "bg-destructive",
    fair: "bg-warning",
    good: "bg-primary/70",
    strong: "bg-primary",
  };
  const strengthText: Record<string, string> = {
    weak: "text-destructive",
    fair: "text-warning",
    good: "text-primary",
    strong: "text-primary",
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Инструменты"
        title="Генератор паролей"
        description="Криптографически стойкая генерация на Web Crypto API прямо в браузере. Ничего не сохраняется и не отправляется на сервер."
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center rounded-xl border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => {
                  setTab("password");
                  regenerate("password", passwordOptions, passphraseOptions);
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 py-2.5 text-xs font-bold transition-colors sm:px-4 sm:text-sm",
                  tab === "password" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <KeyRound className="size-4" /> Пароль
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("passphrase");
                  regenerate("passphrase", passwordOptions, passphraseOptions);
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 py-2.5 text-xs font-bold transition-colors sm:px-4 sm:text-sm",
                  tab === "passphrase" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Sparkles className="size-4" /> Парольная фраза
              </button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            {tab === "password" ? (
              <>
                <div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <label htmlFor="gen-length" className="text-sm font-semibold">
                      Длина пароля
                    </label>
                    <span className="font-mono text-lg font-extrabold text-primary">
                      {passwordOptions.length} {pluralRu(passwordOptions.length, "символ", "символа", "символов")}
                    </span>
                  </div>
                  <Slider
                    id="gen-length"
                    min={8}
                    max={64}
                    value={passwordOptions.length}
                    onChange={(length) => updatePassword({ length })}
                  />
                  <div className="flex justify-between text-[10px] font-medium text-muted-foreground">
                    <span>8</span>
                    <span>64</span>
                  </div>
                </div>
                <div className="space-y-2">
                  <ToggleRow
                    id="gen-lowercase"
                    label="Строчные буквы"
                    hint="a–z"
                    checked={passwordOptions.lowercase}
                    onCheckedChange={(checked) => toggleClass("lowercase", checked)}
                  />
                  <ToggleRow
                    id="gen-uppercase"
                    label="Заглавные буквы"
                    hint="A–Z"
                    checked={passwordOptions.uppercase}
                    onCheckedChange={(checked) => toggleClass("uppercase", checked)}
                  />
                  <ToggleRow
                    id="gen-digits"
                    label="Цифры"
                    hint="0–9"
                    checked={passwordOptions.digits}
                    onCheckedChange={(checked) => toggleClass("digits", checked)}
                  />
                  <ToggleRow
                    id="gen-symbols"
                    label="Специальные символы"
                    hint="!@#$%^&*()…"
                    checked={passwordOptions.symbols}
                    onCheckedChange={(checked) => toggleClass("symbols", checked)}
                  />
                  <ToggleRow
                    id="gen-ambiguous"
                    label="Исключать похожие символы"
                    hint="I, l, 1, O, 0, o"
                    checked={passwordOptions.excludeAmbiguous}
                    onCheckedChange={(checked) => updatePassword({ excludeAmbiguous: checked })}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <label htmlFor="gen-words" className="text-sm font-semibold">
                      Количество слов
                    </label>
                    <span className="font-mono text-lg font-extrabold text-primary">
                      {passphraseOptions.wordCount} {pluralRu(passphraseOptions.wordCount, "слово", "слова", "слов")}
                    </span>
                  </div>
                  <Slider
                    id="gen-words"
                    min={3}
                    max={12}
                    value={passphraseOptions.wordCount}
                    onChange={(wordCount) => updatePassphrase({ wordCount })}
                  />
                  <div className="flex justify-between text-[10px] font-medium text-muted-foreground">
                    <span>3</span>
                    <span>12</span>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="space-y-1.5 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
                    <label htmlFor="gen-separator" className="text-sm font-semibold">
                      Разделитель слов
                    </label>
                    <Select
                      value={separatorKey}
                      onValueChange={(value) => {
                        setSeparatorKey(value);
                        updatePassphrase({ separator: SEPARATORS[value] ?? "-" });
                      }}
                    >
                      <SelectTrigger id="gen-separator">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dash">Дефис — слово-слово</SelectItem>
                        <SelectItem value="underscore">Подчёркивание — слово_слово</SelectItem>
                        <SelectItem value="space">Пробел — слово слово</SelectItem>
                        <SelectItem value="dot">Точка — слово.слово</SelectItem>
                        <SelectItem value="none">Без разделителя</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <ToggleRow
                    id="gen-capitalize"
                    label="Заглавные буквы"
                    hint="Первая буква каждого слова"
                    checked={passphraseOptions.capitalize}
                    onCheckedChange={(capitalize) => updatePassphrase({ capitalize })}
                  />
                  <ToggleRow
                    id="gen-number"
                    label="Добавить цифру"
                    hint="Одна случайная цифра в одном из слов"
                    checked={passphraseOptions.includeNumber}
                    onCheckedChange={(includeNumber) => updatePassphrase({ includeNumber })}
                  />
                </div>
              </>
            )}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Словарь парольных фраз содержит 2048 слов (11 бит на слово). Каждое значение создаётся через crypto.getRandomValues с равномерным
              распределением.
            </p>
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card className="relative overflow-hidden bg-sidebar text-sidebar-foreground">
            <div className="bg-sidebar-dots pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
            <div className="pointer-events-none absolute -right-12 -top-16 size-48 rounded-full bg-sidebar-primary/15 blur-2xl" aria-hidden="true" />
            <CardContent className="relative space-y-5 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                <span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-sidebar-primary sm:text-[11px] sm:tracking-[0.16em]">
                  <Dices className="size-4" /> Сгенерированное значение
                </span>
                <button
                  type="button"
                  onClick={() => {
                    regenerate();
                    toast.success("Создано новое значение");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-sidebar-border bg-sidebar-accent/60 px-3 py-1.5 text-xs font-semibold text-sidebar-foreground transition-colors hover:bg-sidebar-accent"
                >
                  <RefreshCw className="size-3.5" /> Ещё раз
                </button>
              </div>

              {error ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/20 p-3.5 text-sm">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : (
                <div className="min-h-[104px] rounded-2xl border border-sidebar-border bg-[#06120e]/70 p-4 sm:p-5">
                  <p className="break-all font-mono text-lg font-bold leading-relaxed tracking-wide text-sidebar-primary sm:text-xl" aria-live="polite">
                    {result || "…"}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" onClick={() => void handleCopy()} disabled={!result} className="bg-sidebar-primary text-[#052116] hover:bg-sidebar-primary/90">
                  <Copy /> {copied ? "Скопировано" : "Копировать"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => regenerate()}
                  disabled={!result}
                  className="border-sidebar-border bg-sidebar-accent/50 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
                >
                  <RefreshCw /> Сгенерировать
                </Button>
              </div>
              <p className="text-[11px] leading-relaxed text-sidebar-foreground/55">
                При копировании буфер обмена очищается через 30 секунд, если браузер разрешает чтение. Сгенерированные значения не сохраняются в истории.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">Индикатор сложности</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Оценка энтропии по выбранным параметрам</p>
                </div>
                <span className={cn("text-sm font-extrabold", strengthText[strength.level])}>{strength.label}</span>
              </div>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4].map((step) => (
                  <span
                    key={step}
                    className={cn("h-2.5 flex-1 rounded-full transition-colors", step <= strength.score ? strengthColor[strength.level] : "bg-secondary")}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3 text-xs">
                <span className="text-muted-foreground">Энтропия</span>
                <span className="font-mono font-bold text-foreground">≈ {entropy} бит</span>
              </div>
              <div className="flex items-start gap-2.5 rounded-xl bg-accent/45 p-3.5 text-xs leading-relaxed text-accent-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                <p>
                  Для важных аккаунтов выбирайте не менее 80 бит энтропии: длина 16+ символов со всеми наборами или парольная фраза из 5–6 слов. Храните
                  уникальный пароль для каждого сервиса.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-start gap-3 p-4 sm:p-5">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                <LockKeyhole className="size-5" />
              </div>
              <div className="text-xs leading-relaxed text-muted-foreground">
                <p className="text-sm font-bold text-foreground">Где хранить результат?</p>
                <p className="mt-1">
                  Скопируйте значение и сохраните его в новой записи хранилища. Там оно будет зашифровано мастер-ключом и синхронизировано только в
                  зашифрованном виде.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
