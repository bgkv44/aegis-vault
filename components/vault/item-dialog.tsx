"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  History,
  Loader2,
  Save,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tabs, TabsList, TabsTrigger } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useVault, type ItemRevisionEntity } from "@/components/vault/vault-provider";
import { ItemTypeIcon } from "@/components/vault/item-type-icon";
import { CustomFieldsEditor, ItemTypeFields } from "@/components/vault/item-form-fields";
import { ItemDetailsView } from "@/components/vault/item-details-view";
import { copySecret } from "@/lib/clipboard";
import { errorMessage } from "@/lib/client-api";
import { formatDateTime, copyText, safeExternalUrl } from "@/lib/utils";
import {
  ITEM_GROUPS,
  ITEM_TYPE_LIST,
  applyFieldChange,
  getDefaultTypeData,
  getItemLogin,
  getItemSecret,
  getItemTypeDef,
  getItemTypeLabel,
  getItemUrl,
  normalizeItemPayload,
  serializeItemPayload,
  validateItemForm,
} from "@/lib/items/registry";
import type { CustomField, ItemFieldValue, ItemType, ItemTypeData, VaultItemPayload } from "@/lib/types";

const NONE = "__none__";

function parseTagNames(value: string): string[] {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

export function ItemDialog() {
  const vault = useVault();
  const { open, itemId, initialType } = vault.itemDialog;
  const isEdit = Boolean(itemId);
  const item = React.useMemo(
    () => (itemId ? vault.items.find((entry) => entry.dto.id === itemId) : undefined),
    [itemId, vault.items],
  );

  const [type, setType] = React.useState<ItemType>("login");
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [categoryId, setCategoryId] = React.useState(NONE);
  const [tags, setTags] = React.useState("");
  const [data, setData] = React.useState<ItemTypeData>(() => getDefaultTypeData("login"));
  const [customFields, setCustomFields] = React.useState<CustomField[]>([]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [revealed, setRevealed] = React.useState<Record<string, boolean>>({});
  const [typePickerOpen, setTypePickerOpen] = React.useState(false);
  const [typeQuery, setTypeQuery] = React.useState("");
  const [pendingType, setPendingType] = React.useState<ItemType | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [activeTab, setActiveTab] = React.useState<"data" | "view" | "history">("data");
  const [history, setHistory] = React.useState<ItemRevisionEntity[]>([]);
  const [historyLoading, setHistoryLoading] = React.useState(false);

  const draftsRef = React.useRef<Partial<Record<ItemType, ItemTypeData>>>({});
  const revealTimers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const categoryNameById = React.useMemo(
    () => new Map(vault.categories.map((category) => [category.dto.id, category.payload.name])),
    [vault.categories],
  );
  const tagNameById = React.useMemo(
    () => new Map(vault.tags.map((tag) => [tag.dto.id, tag.payload.name])),
    [vault.tags],
  );
  const sshKeys = React.useMemo(
    () =>
      vault.items
        .filter((entry) => !entry.dto.deletedAt && entry.payload.type === "ssh_key")
        .map((entry) => ({
          id: entry.dto.id,
          title: entry.payload.title || "SSH-ключ без названия",
          subtitle:
            (typeof entry.payload.typeSpecificData.fingerprint === "string" && entry.payload.typeSpecificData.fingerprint) ||
            (typeof entry.payload.typeSpecificData.comment === "string" && entry.payload.typeSpecificData.comment) ||
            "",
        })),
    [vault.items],
  );

  const clearRevealed = React.useCallback(() => {
    for (const timer of revealTimers.current.values()) clearTimeout(timer);
    revealTimers.current.clear();
    setRevealed({});
  }, []);

  React.useEffect(() => {
    const timers = revealTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  React.useEffect(() => {
    if (!open) {
      setTitle("");
      setDescription("");
      setData({});
      setCustomFields([]);
      setErrors({});
      setRevealed({});
      setTypePickerOpen(false);
      setTypeQuery("");
      setPendingType(null);
      setActiveTab("data");
      setSaving(false);
      draftsRef.current = {};
      return;
    }
    const payload = item ? normalizeItemPayload(item.payload) : null;
    const nextType = payload?.type ?? initialType ?? "login";
    setType(nextType);
    setTitle(payload?.title ?? "");
    setDescription(payload?.description ?? "");
    setCategoryId(item?.dto.categoryId ?? NONE);
    setTags(
      (item?.dto.tagIds ?? [])
        .map((id) => tagNameById.get(id))
        .filter((name): name is string => Boolean(name))
        .join(", "),
    );
    setData(payload ? { ...getDefaultTypeData(nextType), ...payload.typeSpecificData } : getDefaultTypeData(nextType));
    setCustomFields(payload ? payload.customFields.map((field, index) => ({ ...field, order: index })) : []);
    setErrors({});
    setRevealed({});
    setTypePickerOpen(false);
    setTypeQuery("");
    setPendingType(null);
    setActiveTab("data");
    setSaving(false);
    draftsRef.current = {};
    // Re-initialize only when the dialog opens or switches record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemId, initialType]);

  React.useEffect(() => {
    if (!open || activeTab !== "history" || !itemId) return;
    let cancelled = false;
    setHistoryLoading(true);
    vault
      .getItemHistory(itemId)
      .then((entries) => {
        if (!cancelled) setHistory(entries);
      })
      .catch((error) => {
        if (!cancelled) toast.error(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab, itemId]);

  if (!open) return null;

  const def = getItemTypeDef(type);
  const tagChips = parseTagNames(tags);
  const currentPayload: VaultItemPayload = {
    schemaVersion: 2,
    type,
    title,
    description,
    typeSpecificData: data,
    customFields,
  };
  const currentLogin = getItemLogin(currentPayload);
  const currentSecret = getItemSecret(currentPayload);
  const currentUrl = getItemUrl(currentPayload);

  const toggleReveal = (key: string) => {
    const existing = revealTimers.current.get(key);
    if (existing) {
      clearTimeout(existing);
      revealTimers.current.delete(key);
    }
    setRevealed((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = true;
        const timer = setTimeout(() => {
          revealTimers.current.delete(key);
          setRevealed((current) => {
            const updated = { ...current };
            delete updated[key];
            return updated;
          });
        }, 20_000);
        revealTimers.current.set(key, timer);
      }
      return next;
    });
  };

  const handleCopy = async (value: string, label: string, secret = false) => {
    if (!value) {
      toast.error(`Поле «${label}» пустое`);
      return;
    }
    if (secret) {
      const ok = await copySecret(value, {
        clearAfterMs: 30_000,
        onCleared: (cleared) =>
          toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
      });
      if (ok) toast.success(`${label} скопирован`, { description: "Буфер обмена очистится через 30 секунд." });
      else toast.error("Не удалось скопировать");
    } else if (await copyText(value)) {
      toast.success(`${label} скопирован`);
    } else {
      toast.error("Не удалось скопировать");
    }
  };

  const close = () => {
    clearRevealed();
    setTypePickerOpen(false);
    setPendingType(null);
    vault.closeItemDialog();
  };

  const switchType = (nextType: ItemType) => {
    draftsRef.current[type] = data;
    const nextData = draftsRef.current[nextType] ?? getDefaultTypeData(nextType);
    setType(nextType);
    setData(nextData);
    setErrors({});
    clearRevealed();
    setActiveTab("data");
  };

  const handleTypeSelect = (nextType: ItemType) => {
    setTypePickerOpen(false);
    setTypeQuery("");
    if (nextType === type) return;
    if (isEdit && item && nextType !== item.payload.type) {
      setPendingType(nextType);
      return;
    }
    switchType(nextType);
  };

  const handleFieldChange = (key: string, value: ItemFieldValue) => {
    setData((prev) => applyFieldChange(type, prev, key, value));
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleCustomFieldsChange = (fields: CustomField[]) => {
    setCustomFields(fields.map((field, order) => ({ ...field, order })));
    setErrors((prev) => {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (!key.startsWith("customFields")) next[key] = value;
      }
      return next;
    });
  };

  const handleCreateSshKey = () => {
    close();
    vault.openItemDialog(null, "ssh_key");
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const validationErrors = validateItemForm({ type, title, description, data, customFields });
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      setActiveTab("data");
      toast.error("Проверьте заполнение полей");
      return;
    }
    setSaving(true);
    try {
      const payload = serializeItemPayload({ type, title, description, data, customFields });
      const nextCategoryId = categoryId === NONE ? null : categoryId;
      const tagNames = parseTagNames(tags);
      if (isEdit && itemId) {
        await vault.updateItem(itemId, payload, nextCategoryId, tagNames);
        toast.success("Запись обновлена");
      } else {
        await vault.createItem(payload, nextCategoryId, tagNames);
        toast.success("Запись сохранена в хранилище");
      }
      close();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const loadRevision = (revision: ItemRevisionEntity) => {
    const payload = normalizeItemPayload(revision.payload);
    setType(payload.type);
    setTitle(payload.title);
    setDescription(payload.description);
    setData({ ...getDefaultTypeData(payload.type), ...payload.typeSpecificData });
    setCustomFields(payload.customFields.map((field, index) => ({ ...field, order: index })));
    setErrors({});
    clearRevealed();
    setActiveTab("data");
    toast.info("Версия загружена в форму", { description: "Нажмите «Сохранить», чтобы восстановить её как текущую." });
  };

  const normalizedQuery = typeQuery.trim().toLowerCase();
  const filteredTypes = ITEM_TYPE_LIST.filter((entry) => {
    if (!normalizedQuery) return true;
    return `${entry.label} ${entry.shortLabel} ${entry.description}`.toLowerCase().includes(normalizedQuery);
  });

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{isEdit ? "Запись хранилища" : "Новая запись"}</DialogTitle>
              {isEdit && item?.dto.categoryId ? (
                <Badge variant="secondary">{categoryNameById.get(item.dto.categoryId) ?? "Категория"}</Badge>
              ) : null}
            </div>
            <DialogDescription>
              {isEdit
                ? "Изменения шифруются в браузере. Предыдущая версия сохранится в истории (до 20 версий)."
                : "Данные шифруются в браузере до отправки. Сервер получит только зашифрованный текст."}
            </DialogDescription>
            {isEdit ? (
              <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as "data" | "view" | "history")} className="mt-3">
                <TabsList>
                  <TabsTrigger value="data">Данные</TabsTrigger>
                  <TabsTrigger value="view">Просмотр</TabsTrigger>
                  <TabsTrigger value="history">
                    <History className="size-3.5" /> История
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
          </DialogHeader>

          {activeTab === "data" ? (
            <form id="item-form" onSubmit={onSubmit} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:space-y-5 sm:px-6 sm:py-5" noValidate>
              {isEdit ? (
                <div className="flex flex-wrap gap-2">
                  {currentLogin ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy(currentLogin, "Логин", false)}>
                      <Copy /> Копировать логин
                    </Button>
                  ) : null}
                  {currentSecret ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy(currentSecret, "Секрет", true)}>
                      <Copy /> Копировать секрет
                    </Button>
                  ) : null}
                  {currentUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const url = safeExternalUrl(currentUrl);
                        if (!url) {
                          toast.error("Укажите корректный URL с http:// или https://");
                          return;
                        }
                        window.open(url, "_blank", "noopener,noreferrer");
                      }}
                    >
                      <ExternalLink /> Открыть ссылку
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Тип записи" htmlFor="item-type">
                  <div className="relative">
                    <button
                      type="button"
                      id="item-type"
                      onClick={() => setTypePickerOpen((value) => !value)}
                      className="flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card/80 px-3 py-2 text-left text-base text-foreground shadow-sm transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 sm:h-10 sm:text-sm"
                      aria-haspopup="listbox"
                      aria-expanded={typePickerOpen}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ItemTypeIcon icon={def.icon} className="size-4 shrink-0 text-primary" />
                        <span className="truncate">{def.label}</span>
                      </span>
                      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </div>
                </Field>
                <Field label="Категория" htmlFor="item-category">
                  <Select value={categoryId} onValueChange={setCategoryId}>
                    <SelectTrigger id="item-category">
                      <SelectValue placeholder="Без категории" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Без категории</SelectItem>
                      {vault.categories.map((category) => (
                        <SelectItem key={category.dto.id} value={category.dto.id}>
                          {category.payload.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              {typePickerOpen ? (
                <div className="rounded-xl border border-border bg-card p-2 shadow-[var(--shadow-soft)]" role="listbox" aria-label="Выбор типа записи">
                  <div className="relative mb-2">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      autoFocus
                      value={typeQuery}
                      onChange={(event) => setTypeQuery(event.target.value)}
                      placeholder="Поиск типа записи…"
                      className="pl-9"
                      aria-label="Поиск типа записи"
                    />
                  </div>
                  <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
                    {ITEM_GROUPS.map((group) => {
                      const groupTypes = filteredTypes.filter((entry) => entry.group === group.id);
                      if (groupTypes.length === 0) return null;
                      return (
                        <div key={group.id}>
                          <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{group.label}</p>
                          <div className="space-y-0.5">
                            {groupTypes.map((entry) => (
                              <button
                                key={entry.type}
                                type="button"
                                role="option"
                                aria-selected={entry.type === type}
                                data-testid={`item-type-option-${entry.type}`}
                                onClick={() => handleTypeSelect(entry.type)}
                                className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none"
                              >
                                <ItemTypeIcon icon={entry.icon} className="mt-0.5 size-4 shrink-0 text-primary" />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm font-semibold">{entry.label}</span>
                                  <span className="block text-xs text-muted-foreground">{entry.description}</span>
                                </span>
                                {entry.type === type ? <Check className="mt-0.5 size-4 shrink-0 text-primary" /> : null}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {filteredTypes.length === 0 ? (
                      <p className="px-2 py-4 text-center text-xs text-muted-foreground">Тип не найден</p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <Field label="Название" htmlFor="item-title" error={errors.title}>
                <Input
                  id="item-title"
                  placeholder={def.type === "server" ? "Например, Production VPS" : "Например, GitHub — рабочий аккаунт"}
                  autoFocus
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    if (errors.title) setErrors((prev) => ({ ...prev, title: "" }));
                  }}
                  aria-invalid={Boolean(errors.title)}
                />
              </Field>

              <ItemTypeFields
                type={type}
                data={data}
                errors={errors}
                revealed={revealed}
                onToggleReveal={toggleReveal}
                onChange={handleFieldChange}
                onCopy={(value, label, secret) => void handleCopy(value, label, secret)}
                sshKeys={sshKeys}
                onCreateSshKey={handleCreateSshKey}
              />

              <Field label="Теги" htmlFor="item-tags" hint="Через запятую">
                <Input id="item-tags" placeholder="работа, почта, важное" value={tags} onChange={(event) => setTags(event.target.value)} />
                {tagChips.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {tagChips.map((tag) => (
                      <Badge key={tag} variant="secondary">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </Field>

              <Field label="Описание и заметки" htmlFor="item-description" error={errors.description}>
                <Textarea
                  id="item-description"
                  rows={3}
                  placeholder="Дополнительная информация, комментарии…"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  aria-invalid={Boolean(errors.description)}
                />
              </Field>

              <CustomFieldsEditor
                fields={customFields}
                errors={errors}
                revealed={revealed}
                onToggleReveal={toggleReveal}
                onChange={handleCustomFieldsChange}
                onCopy={(value, label, secret) => void handleCopy(value, label, secret)}
              />
            </form>
          ) : activeTab === "view" ? (
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              {item ? (
                <ItemDetailsView
                  payload={normalizeItemPayload(item.payload)}
                  sshKeys={sshKeys}
                  revealed={revealed}
                  onToggleReveal={toggleReveal}
                  onCopy={(value, label, secret) => void handleCopy(value, label, secret)}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              {historyLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" /> Расшифровываем историю…
                </div>
              ) : history.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center sm:px-6 sm:py-12">
                  <History className="mx-auto mb-3 size-6 text-muted-foreground" />
                  <p className="text-sm font-semibold">История пока пуста</p>
                  <p className="mt-1 text-xs text-muted-foreground">Предыдущие версии появятся здесь после изменения содержимого записи.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Каждая версия хранится на сервере только в зашифрованном виде и расшифровывается локально.
                  </p>
                  {history.map((revision) => (
                    <div key={revision.id} className="flex flex-col gap-3 rounded-xl border border-border/80 bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{revision.payload.title || "Без названия"}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Clock className="size-3.5" /> {formatDateTime(revision.createdAt)} · {getItemTypeLabel(revision.payload.type)}
                        </p>
                        {getItemLogin(revision.payload) ? <p className="mt-1 truncate text-xs text-muted-foreground">{getItemLogin(revision.payload)}</p> : null}
                      </div>
                      <Button type="button" variant="outline" size="sm" onClick={() => loadRevision(revision)}>
                        Загрузить в форму
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            {activeTab === "data" ? (
              <>
                <Button type="button" variant="outline" onClick={close} disabled={saving}>
                  <X /> Отмена
                </Button>
                <Button type="submit" form="item-form" disabled={saving}>
                  {saving ? <Loader2 className="animate-spin" /> : <Save />}
                  {saving ? "Шифруем и сохраняем…" : isEdit ? "Сохранить изменения" : "Сохранить запись"}
                </Button>
              </>
            ) : (
              <Button type="button" variant="outline" onClick={close}>
                Закрыть
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingType !== null} onOpenChange={(next) => (next ? null : setPendingType(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Изменить тип записи?</AlertDialogTitle>
            <AlertDialogDescription>
              Вы меняете тип записи. Специальные поля предыдущего типа не будут перенесены в новый тип. Общие поля и дополнительные пользовательские поля сохранятся. Продолжить?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingType) switchType(pendingType);
                setPendingType(null);
              }}
            >
              Изменить тип
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
