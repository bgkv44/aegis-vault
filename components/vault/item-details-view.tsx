"use client";

import * as React from "react";
import { Copy, Eye, EyeOff, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ItemTypeIcon } from "@/components/vault/item-type-icon";
import { TotpCodeView } from "@/components/vault/totp-code-view";
import { cn, safeExternalUrl } from "@/lib/utils";
import {
  getItemFieldDisplayValue,
  getItemFieldWarning,
  getItemTypeDef,
  getRecoveryCodes,
  getString,
  isFieldVisible,
  type ItemFieldDef,
} from "@/lib/items/registry";
import type { CustomField, ItemTypeData, VaultItemPayload } from "@/lib/types";

type CopyHandler = (value: string, label: string, secret?: boolean) => void;

function MaskedValue({
  value,
  label,
  visible,
  onToggle,
  onCopy,
  multiline,
}: {
  value: string;
  label: string;
  visible: boolean;
  onToggle: () => void;
  onCopy: () => void;
  multiline?: boolean;
}) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/25 p-2.5">
      <div className={cn("break-all font-mono text-xs", multiline && "whitespace-pre-wrap", !visible && "text-muted-foreground")}>
        {visible ? value : multiline ? `••••••••••••${value.includes("\n") ? ` (${value.split("\n").length} строк)` : ""}` : "••••••••••••"}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" size="sm" onClick={onToggle}>
          {visible ? <EyeOff /> : <Eye />} {visible ? "Скрыть" : "Показать"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCopy}>
          <Copy /> Копировать
        </Button>
      </div>
    </div>
  );
}

function ViewField({
  field,
  data,
  sshKeys,
  revealed,
  onToggleReveal,
  onCopy,
}: {
  field: ItemFieldDef;
  data: ItemTypeData;
  sshKeys: Array<{ id: string; title: string; subtitle: string }>;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onCopy: CopyHandler;
}) {
  const value = getString(data, field.key);
  const warning = getItemFieldWarning(field, data);
  if (field.kind === "recovery_codes") {
    const codes = getRecoveryCodes(data, field.key);
    if (codes.length === 0) return null;
    return (
      <div className="space-y-2 sm:col-span-2">
        <p className="text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">{field.label}</p>
        <div className="space-y-2">
          {codes.map((code, index) => {
            const key = `view-code-${code.id}`;
            const visible = Boolean(revealed[key]);
            return (
              <div key={code.id} className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/25 p-2.5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="w-6 shrink-0 text-[11px] text-muted-foreground">{index + 1}.</span>
                  <span className={cn("min-w-0 break-all font-mono text-xs", !visible && "text-muted-foreground")}>
                    {visible ? code.value : "••••••••••••"}
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Badge variant={code.used ? "secondary" : "outline"} className="normal-case tracking-normal">
                    {code.used ? "Использован" : "Не использован"}
                  </Badge>
                  <Button type="button" variant="ghost" size="iconSm" onClick={() => onToggleReveal(key)} aria-label={visible ? "Скрыть код" : "Показать код"} title={visible ? "Скрыть" : "Показать"}>
                    {visible ? <EyeOff /> : <Eye />}
                  </Button>
                  <Button type="button" variant="ghost" size="iconSm" onClick={() => onCopy(code.value, `Код ${index + 1}`, true)} aria-label="Копировать код" title="Копировать код">
                    <Copy />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  if (!value) return null;
  const display = field.kind === "ssh_key_ref" ? sshKeys.find((key) => key.id === value)?.title ?? "SSH-ключ не найден в хранилище" : getItemFieldDisplayValue(field, data);
  const isSecret = Boolean(field.secret || field.kind === "password");
  const revealKey = `view-field-${field.key}`;
  const visible = Boolean(revealed[revealKey]);
  const wide = field.kind === "textarea" || field.kind === "url" || field.kind === "ssh_key_ref";
  const url = field.openUrl ? safeExternalUrl(value) : null;
  return (
    <div className={cn("space-y-1.5", wide && "sm:col-span-2")}>
      <p className="text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">{field.label}</p>
      {isSecret ? (
        <MaskedValue
          value={value}
          label={field.label}
          visible={visible}
          onToggle={() => onToggleReveal(revealKey)}
          onCopy={() => onCopy(value, field.label, true)}
          multiline={field.kind === "textarea"}
        />
      ) : (
        <div className="flex items-start gap-2">
          <p className={cn("min-w-0 flex-1 break-words text-sm", field.kind === "textarea" && "whitespace-pre-wrap", (field.kind === "url" || field.kind === "ssh_key_ref") && "break-all font-mono text-xs")}>
            {display}
          </p>
          <div className="flex shrink-0 gap-1">
            {url ? (
              <Button type="button" variant="ghost" size="iconSm" onClick={() => window.open(url, "_blank", "noopener,noreferrer")} aria-label="Открыть URL" title="Открыть URL">
                <ExternalLink />
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="iconSm" onClick={() => onCopy(value, field.label, false)} aria-label={`Копировать: ${field.label}`} title="Копировать">
              <Copy />
            </Button>
          </div>
        </div>
      )}
      {warning ? <p className="text-xs font-medium text-warning">{warning}</p> : null}
    </div>
  );
}

function CustomFieldView({
  field,
  revealed,
  onToggleReveal,
  onCopy,
}: {
  field: CustomField;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onCopy: CopyHandler;
}) {
  if (!field.label && !field.value) return null;
  const isSecret = field.secret || field.type === "secret";
  const key = `view-custom-${field.id}`;
  const visible = Boolean(revealed[key]);
  const display = field.type === "boolean" ? (field.value === "true" ? "Да" : "Нет") : field.value;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">{field.label || "Поле"}</p>
      {isSecret ? (
        <MaskedValue
          value={field.value}
          label={field.label || "Поле"}
          visible={visible}
          onToggle={() => onToggleReveal(key)}
          onCopy={() => onCopy(field.value, field.label || "Поле", true)}
          multiline={field.type === "multiline"}
        />
      ) : (
        <div className="flex items-start gap-2">
          <p className={cn("min-w-0 flex-1 break-words text-sm", field.type === "multiline" && "whitespace-pre-wrap")}>{display || "—"}</p>
          {field.value ? (
            <Button type="button" variant="ghost" size="iconSm" onClick={() => onCopy(field.value, field.label || "Поле", false)} aria-label="Копировать значение" title="Копировать">
              <Copy />
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function ItemDetailsView({
  payload,
  sshKeys,
  revealed,
  onToggleReveal,
  onCopy,
}: {
  payload: VaultItemPayload;
  sshKeys: Array<{ id: string; title: string; subtitle: string }>;
  revealed: Record<string, boolean>;
  onToggleReveal: (key: string) => void;
  onCopy: CopyHandler;
}) {
  const def = getItemTypeDef(payload.type);
  const data = payload.typeSpecificData;
  const visibleFields = def.fields.filter((field) => isFieldVisible(field, data));
  const totpSecret = payload.type === "totp" ? getString(data, "secret") : "";
  const hasAny = visibleFields.some((field) => (field.kind === "recovery_codes" ? getRecoveryCodes(data, field.key).length > 0 : Boolean(getString(data, field.key)))) || payload.customFields.length > 0 || Boolean(payload.description);
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/25 p-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
          <ItemTypeIcon icon={def.icon} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-bold">{payload.title || "Без названия"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{def.label}</p>
        </div>
      </div>

      {totpSecret ? (
        <TotpCodeView
          secret={totpSecret}
          algorithm={data.algorithm}
          digits={data.digits}
          period={data.period}
          onCopy={onCopy}
        />
      ) : null}

      {!hasAny ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">В записи пока нет заполненных полей.</p>
      ) : (
        <>
          {visibleFields.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {visibleFields.map((field) => (
                <ViewField key={field.key} field={field} data={data} sshKeys={sshKeys} revealed={revealed} onToggleReveal={onToggleReveal} onCopy={onCopy} />
              ))}
            </div>
          ) : null}

          {payload.description ? (
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground">Заметки</p>
              <p className="whitespace-pre-wrap break-words text-sm">{payload.description}</p>
            </div>
          ) : null}

          {payload.customFields.length > 0 ? (
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Дополнительные поля</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {payload.customFields.map((field) => (
                  <CustomFieldView key={field.id} field={field} revealed={revealed} onToggleReveal={onToggleReveal} onCopy={onCopy} />
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
