"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Plus,
  Trash2,
  TriangleAlert,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox, Switch } from "@/components/ui/switch";
import { cn, safeExternalUrl } from "@/lib/utils";
import { DEFAULT_PASSWORD_OPTIONS, generatePassword } from "@/lib/crypto/password-generator";
import {
  CUSTOM_FIELD_TYPES,
  createEmptyCustomField,
  createRecoveryCode,
  getItemFieldWarning,
  getItemTypeDef,
  getRecoveryCodes,
  getString,
  isFieldRequired,
  isFieldVisible,
  type ItemFieldDef,
} from "@/lib/items/registry";
import type { CustomField, CustomFieldType, ItemFieldValue, ItemType, ItemTypeData, RecoveryCode } from "@/lib/types";

type CopyHandler = (value: string, label: string, secret?: boolean) => void;

type ItemFieldsProps = {
  type: ItemType;
  data: ItemTypeData;
  errors: Record<string, string>;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onChange: (key: string, value: ItemFieldValue) => void;
  onCopy: CopyHandler;
  sshKeys: Array<{ id: string; title: string; subtitle: string }>;
  onCreateSshKey: () => void;
};

function FieldLabel({ field, required }: { field: ItemFieldDef; required: boolean }) {
  return (
    <>
      {field.label}
      {required ? <span className="text-destructive"> *</span> : null}
    </>
  );
}

function PasswordInput({
  id,
  value,
  visible,
  onChange,
  onToggle,
  onCopy,
  label,
  placeholder,
  ariaInvalid,
}: {
  id: string;
  value: string;
  visible: boolean;
  onChange: (value: string) => void;
  onToggle: () => void;
  onCopy: () => void;
  label: string;
  placeholder?: string;
  ariaInvalid?: boolean;
}) {
  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? "••••••••••••"}
          autoComplete="new-password"
          spellCheck={false}
          className="pr-10 font-mono"
          aria-invalid={ariaInvalid}
        />
        <button
          type="button"
          onClick={onToggle}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
          aria-label={visible ? `Скрыть: ${label}` : `Показать: ${label}`}
          title={visible ? "Скрыть через 20 секунд" : "Показать"}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      <Button type="button" variant="outline" size="icon" onClick={onCopy} aria-label={`Копировать: ${label}`} title="Копировать">
        <Copy />
      </Button>
    </div>
  );
}

function RecoveryCodesEditor({
  field,
  codes,
  errors,
  revealed,
  onToggleReveal,
  onChange,
  onCopy,
}: {
  field: ItemFieldDef;
  codes: RecoveryCode[];
  errors: Record<string, string>;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onChange: (codes: RecoveryCode[]) => void;
  onCopy: CopyHandler;
}) {
  const update = (index: number, patch: Partial<RecoveryCode>) => {
    onChange(codes.map((code, current) => (current === index ? { ...code, ...patch } : code)));
  };
  return (
    <div className="space-y-3 sm:col-span-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold">
            {field.label}
            {isFieldRequired(field, {}) ? <span className="text-destructive"> *</span> : null}
          </p>
          <p className="text-xs text-muted-foreground">Добавляйте коды по одному. Значения скрыты по умолчанию.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...codes, createRecoveryCode()])} disabled={codes.length >= 200}>
          <Plus /> Добавить код
        </Button>
      </div>
      {codes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-4 text-center text-xs text-muted-foreground">
          Кодов пока нет
        </div>
      ) : (
        <div className="space-y-2">
          {codes.map((code, index) => {
            const visible = Boolean(revealed[code.id]);
            return (
              <div key={code.id} className="rounded-xl border border-border/80 bg-muted/30 p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1">
                    <Input
                      type={visible ? "text" : "password"}
                      value={code.value}
                      onChange={(event) => update(index, { value: event.target.value })}
                      placeholder={`Код ${index + 1}`}
                      autoComplete="off"
                      spellCheck={false}
                      className="pr-10 font-mono"
                      aria-label={`Код восстановления ${index + 1}`}
                      aria-invalid={Boolean(errors[`${field.key}.${index}`])}
                    />
                    <button
                      type="button"
                      onClick={() => onToggleReveal(code.id)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
                      aria-label={visible ? "Скрыть код" : "Показать код"}
                    >
                      {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Checkbox checked={code.used} onCheckedChange={(checked) => update(index, { used: checked === true })} aria-label="Код использован" />
                    Использован
                  </label>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="ghost" size="iconSm" onClick={() => onCopy(code.value, `Код ${index + 1}`, true)} aria-label="Копировать код" title="Копировать код">
                      <Copy />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="iconSm"
                      onClick={() => onChange(codes.filter((_, current) => current !== index))}
                      aria-label="Удалить код"
                      title="Удалить код"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                {errors[`${field.key}.${index}`] ? <p className="mt-1.5 text-xs font-medium text-destructive">{errors[`${field.key}.${index}`]}</p> : null}
              </div>
            );
          })}
        </div>
      )}
      {errors[field.key] ? <p className="text-xs font-medium text-destructive">{errors[field.key]}</p> : null}
    </div>
  );
}

export function ItemTypeFields({
  type,
  data,
  errors,
  revealed,
  onToggleReveal,
  onChange,
  onCopy,
  sshKeys,
  onCreateSshKey,
}: ItemFieldsProps) {
  const def = getItemTypeDef(type);
  const visibleFields = def.fields.filter((field) => isFieldVisible(field, data));
  const sections = Array.from(new Set(visibleFields.map((field) => field.section).filter(Boolean)));

  const renderField = (field: ItemFieldDef) => {
    const value = getString(data, field.key);
    const required = isFieldRequired(field, data);
    const error = errors[field.key];
    const warning = getItemFieldWarning(field, data);
    const id = `item-${field.key}`;
    const wide = field.kind === "textarea" || field.kind === "url" || field.kind === "recovery_codes" || field.kind === "ssh_key_ref";
    const visible = Boolean(revealed[field.key]);

    if (field.kind === "recovery_codes") {
      return (
        <RecoveryCodesEditor
          key={field.key}
          field={field}
          codes={getRecoveryCodes(data, field.key)}
          errors={errors}
          revealed={revealed}
          onToggleReveal={onToggleReveal}
          onChange={(codes) => onChange(field.key, codes)}
          onCopy={onCopy}
        />
      );
    }

    let control: React.ReactNode;
    if (field.kind === "select") {
      control = (
        <Select value={value} onValueChange={(next) => onChange(field.key, next)}>
          <SelectTrigger id={id} aria-invalid={Boolean(error)}>
            <SelectValue placeholder="Выберите значение" />
          </SelectTrigger>
          <SelectContent>
            {field.options?.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    } else if (field.kind === "ssh_key_ref") {
      const hasCurrent = value && !sshKeys.some((key) => key.id === value);
      control = (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={value} onValueChange={(next) => onChange(field.key, next)}>
            <SelectTrigger id={id} className="flex-1" aria-invalid={Boolean(error)}>
              <SelectValue placeholder={sshKeys.length ? "Выберите SSH-ключ" : "Нет записей SSH-ключей"} />
            </SelectTrigger>
            <SelectContent>
              {hasCurrent ? <SelectItem value={value}>Текущий ключ (не найден в хранилище)</SelectItem> : null}
              {sshKeys.map((key) => (
                <SelectItem key={key.id} value={key.id}>
                  {key.title}{key.subtitle ? ` — ${key.subtitle}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" onClick={onCreateSshKey} className="shrink-0">
            <Plus /> Создать SSH-ключ
          </Button>
        </div>
      );
    } else if (field.kind === "checkbox") {
      control = (
        <label className="flex h-10 cursor-pointer items-center gap-2 text-sm">
          <Switch checked={value === "true"} onCheckedChange={(checked) => onChange(field.key, checked ? "true" : "false")} aria-label={field.label} />
          <span className="text-muted-foreground">{value === "true" ? "Да" : "Нет"}</span>
        </label>
      );
    } else if (field.kind === "textarea") {
      if (field.secret) {
        control = visible ? (
          <div className="space-y-2">
            <Textarea
              id={id}
              rows={field.rows ?? 4}
              value={value}
              onChange={(event) => onChange(field.key, event.target.value)}
              placeholder={field.placeholder}
              spellCheck={false}
              className="font-mono text-xs"
              aria-invalid={Boolean(error)}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onToggleReveal(field.key)}>
                <EyeOff /> Скрыть
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => onCopy(value, field.label, true)}>
                <Copy /> Копировать
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-input bg-card/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
              {value ? `••••••••••••${value.includes("\n") ? ` (${value.split("\n").length} строк)` : ""}` : "Не заполнено"}
            </span>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onToggleReveal(field.key)}>
                <Eye /> Показать
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => onCopy(value, field.label, true)} disabled={!value}>
                <Copy /> Копировать
              </Button>
            </div>
          </div>
        );
      } else {
        control = (
          <Textarea
            id={id}
            rows={field.rows ?? 4}
            value={value}
            onChange={(event) => onChange(field.key, event.target.value)}
            placeholder={field.placeholder}
            spellCheck={false}
            className={field.key === "content" ? "font-mono text-sm" : undefined}
            aria-invalid={Boolean(error)}
          />
        );
      }
    } else if (field.kind === "password") {
      control = (
        <div className="flex gap-2">
          <div className="flex-1">
            <PasswordInput
              id={id}
              value={value}
              visible={visible}
              onChange={(next) => onChange(field.key, next)}
              onToggle={() => onToggleReveal(field.key)}
              onCopy={() => onCopy(value, field.label, true)}
              label={field.label}
              placeholder={field.placeholder}
              ariaInvalid={Boolean(error)}
            />
          </div>
          {field.generatePassword ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => {
                onChange(field.key, generatePassword(DEFAULT_PASSWORD_OPTIONS));
                toast.success("Пароль сгенерирован", { description: "Он появится в поле и скроется через 20 секунд." });
              }}
              aria-label="Сгенерировать пароль"
              title="Сгенерировать пароль"
            >
              <Wand2 />
            </Button>
          ) : null}
        </div>
      );
    } else {
      const inputType =
        field.kind === "email"
          ? "email"
          : field.kind === "tel"
            ? "tel"
            : field.kind === "url"
              ? "url"
              : field.kind === "number"
                ? "number"
                : field.kind === "date"
                  ? "date"
                  : "text";
      control = (
        <div className="flex gap-2">
          <Input
            id={id}
            type={inputType}
            value={value}
            onChange={(event) => onChange(field.key, event.target.value)}
            placeholder={field.placeholder}
            min={field.min}
            max={field.max}
            step={field.integer ? 1 : undefined}
            inputMode={field.kind === "number" ? "numeric" : undefined}
            autoComplete="off"
            spellCheck={false}
            className={cn((field.kind === "url" || field.kind === "number") && "font-mono")}
            aria-invalid={Boolean(error)}
          />
          {field.openUrl ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => {
                const url = safeExternalUrl(value);
                if (!url) {
                  toast.error("Укажите корректный URL с http:// или https://");
                  return;
                }
                window.open(url, "_blank", "noopener,noreferrer");
              }}
              aria-label="Открыть URL"
              title="Открыть URL"
            >
              <ExternalLink />
            </Button>
          ) : null}
          {field.copyable ? (
            <Button type="button" variant="outline" size="icon" onClick={() => onCopy(value, field.label, false)} aria-label={`Копировать: ${field.label}`} title="Копировать">
              <Copy />
            </Button>
          ) : null}
        </div>
      );
    }

    return (
      <Field
        key={field.key}
        label={<FieldLabel field={field} required={required} />}
        htmlFor={id}
        hint={field.hint}
        error={error}
        className={wide ? "sm:col-span-2" : undefined}
      >
        {control}
        {warning ? (
          <p className="flex items-start gap-1.5 text-xs font-medium text-warning">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> {warning}
          </p>
        ) : null}
      </Field>
    );
  };

  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <div key={section} className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">{section}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {visibleFields.filter((field) => field.section === section).map(renderField)}
          </div>
        </div>
      ))}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {visibleFields.filter((field) => !field.section).map(renderField)}
      </div>
    </div>
  );
}

type CustomFieldsEditorProps = {
  fields: CustomField[];
  errors: Record<string, string>;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onChange: (fields: CustomField[]) => void;
  onCopy: CopyHandler;
};

export function CustomFieldsEditor({ fields, errors, revealed, onToggleReveal, onChange, onCopy }: CustomFieldsEditorProps) {
  const update = (index: number, patch: Partial<CustomField>) => {
    onChange(fields.map((field, current) => (current === index ? { ...field, ...patch } : field)));
  };
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    const [entry] = next.splice(index, 1);
    next.splice(target, 0, entry!);
    onChange(next.map((field, order) => ({ ...field, order })));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <div>
          <p className="text-sm font-semibold">Дополнительные поля</p>
          <p className="text-xs text-muted-foreground">Произвольные поля с типом, признаком секретности и порядком. Шифруются вместе с записью.</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...fields, createEmptyCustomField(fields.length)])}
          disabled={fields.length >= 30}
        >
          <Plus /> Добавить поле
        </Button>
      </div>
      {errors.customFields ? <p className="text-xs font-medium text-destructive">{errors.customFields}</p> : null}
      {fields.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-4 text-center text-xs text-muted-foreground">
          Дополнительных полей нет
        </div>
      ) : (
        <div className="space-y-2.5">
          {fields.map((field, index) => {
            const secretVisible = Boolean(revealed[field.id]);
            const valueError = errors[`customFields.${index}.value`];
            const labelError = errors[`customFields.${index}.label`];
            const isSecret = field.secret || field.type === "secret";
            let valueControl: React.ReactNode;
            if (field.type === "multiline") {
              valueControl = isSecret && !secretVisible ? (
                <div className="flex flex-col gap-2 rounded-lg border border-input bg-card/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
                    {field.value ? `••••••••••••${field.value.includes("\n") ? ` (${field.value.split("\n").length} строк)` : ""}` : "Не заполнено"}
                  </span>
                  <Button type="button" variant="outline" size="sm" onClick={() => onToggleReveal(field.id)}>
                    <Eye /> Показать
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Textarea
                    rows={2}
                    value={field.value}
                    onChange={(event) => update(index, { value: event.target.value })}
                    placeholder="Значение"
                    spellCheck={false}
                    aria-label={`Значение поля ${index + 1}`}
                    aria-invalid={Boolean(valueError)}
                  />
                  {isSecret ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => onToggleReveal(field.id)}>
                      <EyeOff /> Скрыть
                    </Button>
                  ) : null}
                </div>
              );
            } else if (field.type === "boolean") {
              valueControl = (
                <Select value={field.value || "false"} onValueChange={(next) => update(index, { value: next })}>
                  <SelectTrigger aria-label={`Значение поля ${index + 1}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">Да</SelectItem>
                    <SelectItem value="false">Нет</SelectItem>
                  </SelectContent>
                </Select>
              );
            } else {
              const inputType =
                isSecret
                  ? secretVisible
                    ? "text"
                    : "password"
                  : field.type === "number"
                    ? "number"
                    : field.type === "url"
                      ? "url"
                      : field.type === "email"
                        ? "email"
                        : field.type === "phone"
                          ? "tel"
                          : field.type === "date"
                            ? "date"
                            : "text";
              valueControl = (
                <div className="relative">
                  <Input
                    type={inputType}
                    value={field.value}
                    onChange={(event) => update(index, { value: event.target.value })}
                    placeholder="Значение"
                    autoComplete="off"
                    spellCheck={false}
                    className={cn("font-mono", isSecret && "pr-10")}
                    aria-label={`Значение поля ${index + 1}`}
                    aria-invalid={Boolean(valueError)}
                  />
                  {isSecret ? (
                    <button
                      type="button"
                      onClick={() => onToggleReveal(field.id)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
                      aria-label={secretVisible ? "Скрыть значение" : "Показать значение"}
                    >
                      {secretVisible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  ) : null}
                </div>
              );
            }
            return (
              <div key={field.id} className="rounded-xl border border-border/80 bg-muted/30 p-3">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-start">
                  <div className="flex-1 space-y-1.5">
                    <Input
                      placeholder="Название поля"
                      value={field.label}
                      onChange={(event) => update(index, { label: event.target.value })}
                      aria-label={`Название поля ${index + 1}`}
                      aria-invalid={Boolean(labelError)}
                    />
                    {labelError ? <p className="text-xs font-medium text-destructive">{labelError}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={field.type}
                      onValueChange={(next) => {
                        const nextType = next as CustomFieldType;
                        update(index, {
                          type: nextType,
                          secret: nextType === "secret" ? true : field.secret,
                          value: nextType === "boolean" && !field.value ? "false" : field.value,
                        });
                      }}
                    >
                      <SelectTrigger className="w-[180px]" aria-label={`Тип поля ${index + 1}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CUSTOM_FIELD_TYPES.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Switch
                        checked={isSecret}
                        onCheckedChange={(checked) => update(index, { secret: checked, type: checked && field.type === "text" ? "secret" : !checked && field.type === "secret" ? "text" : field.type })}
                        aria-label="Секретное поле"
                      />
                      Секрет
                    </label>
                    <Button type="button" variant="ghost" size="iconSm" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Переместить выше" title="Выше">
                      <ArrowUp />
                    </Button>
                    <Button type="button" variant="ghost" size="iconSm" onClick={() => move(index, 1)} disabled={index === fields.length - 1} aria-label="Переместить ниже" title="Ниже">
                      <ArrowDown />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="iconSm"
                      onClick={() => onChange(fields.filter((_, current) => current !== index).map((entry, order) => ({ ...entry, order })))}
                      aria-label="Удалить поле"
                      title="Удалить поле"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                <div className="mt-2 flex items-start gap-2">
                  <div className="flex-1">
                    {valueControl}
                    {valueError ? <p className="mt-1 text-xs font-medium text-destructive">{valueError}</p> : null}
                  </div>
                  <Button type="button" variant="outline" size="icon" onClick={() => onCopy(field.value, field.label || "Значение", isSecret)} aria-label="Копировать значение" title="Копировать значение">
                    <Copy />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
