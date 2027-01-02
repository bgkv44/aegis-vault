"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, DatabaseBackup, Download, History, RefreshCw, RotateCcw, Upload } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ReauthDialog } from "@/components/admin/reauth-dialog";
import { ApiClientError, apiFetch, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";

type StoredBackup = {
  name: string;
  createdAt: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
};

type BackupFile = {
  format: "aegis-vault-user-backup";
  version: 1;
  ownerId: string;
  createdAt: string;
  appVersion?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
};

type DialogState =
  | { kind: "create" }
  | { kind: "restore"; backup: StoredBackup }
  | { kind: "upload"; fileName: string; backup: BackupFile; rowCount: number }
  | null;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export default function UserBackupPage() {
  const [backups, setBackups] = React.useState<StoredBackup[] | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<DialogState>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [restored, setRestored] = React.useState<{
    name: string;
    rowCount: number;
    restoredTables: number;
    safetyBackup?: string;
  } | null>(null);

  const load = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await apiFetch<{ backups: StoredBackup[] }>("/api/vault/backups");
      setBackups(result.backups);
      setError(null);
    } catch (err) {
      if (!silent) setError(errorMessage(err));
      else toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFileError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setFileError("Файл не является JSON-файлом резервной копии");
      return;
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed as Partial<BackupFile>).format !== "aegis-vault-user-backup" ||
      (parsed as Partial<BackupFile>).version !== 1 ||
      typeof (parsed as Partial<BackupFile>).ownerId !== "string" ||
      !(parsed as Partial<BackupFile>).tables ||
      typeof (parsed as Partial<BackupFile>).tables !== "object" ||
      Array.isArray((parsed as Partial<BackupFile>).tables)
    ) {
      setFileError("Файл не является корректной копией хранилища");
      return;
    }
    const backup = parsed as BackupFile;
    const rowCount = Object.values(backup.tables).reduce(
      (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
      0,
    );
    setDialog({ kind: "upload", fileName: file.name, backup, rowCount });
  };

  const handleConfirm = async (loginPassword: string) => {
    if (!dialog) return;
    try {
      if (dialog.kind === "create") {
        await apiFetch<{ ok: boolean; backup: StoredBackup }>("/api/vault/backups", {
          method: "POST",
          body: { loginPassword },
        });
        setDialog(null);
        toast.success("Резервная копия ваших данных создана");
        setRestored(null);
        await load(true);
      } else {
        const result =
          dialog.kind === "restore"
            ? await apiFetch<{
                ok: boolean;
                restoredTables: string[];
                rowCount: number;
                name: string;
                safetyBackup?: string;
              }>(`/api/vault/backups/${encodeURIComponent(dialog.backup.name)}/restore`, {
                method: "POST",
                body: { loginPassword },
              })
            : await apiFetch<{
                ok: boolean;
                restoredTables: string[];
                rowCount: number;
                safetyBackup?: string;
              }>("/api/vault/backups/restore", {
                method: "POST",
                body: { loginPassword, backup: dialog.backup },
              });
        const restoredName = dialog.kind === "restore" ? dialog.backup.name : dialog.fileName;
        setDialog(null);
        setRestored({
          name: restoredName,
          rowCount: result.rowCount,
          restoredTables: result.restoredTables.length,
          safetyBackup: result.safetyBackup,
        });
        toast.success("Ваши данные восстановлены из копии");
        await load(true);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        window.location.assign("/login?expired=1");
        return;
      }
      throw err;
    }
  };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Аккаунт"
        title="Резервные копии хранилища"
        description="Создание и восстановление полной копии вашего хранилища: все записи (включая пароли, SSH- и API-ключи), заметки, блокноты, категории, теги, избранное и история изменений. Пароль входа, ключи шифрования, сеансы и 2FA остаются на сервере и не меняются."
        actions={
          <Button variant="outline" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw /> Обновить
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
              <DatabaseBackup className="size-5" />
            </span>
            <div>
              <CardTitle>Создать копию моих данных</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Сохраняет все данные вашего хранилища: записи с паролями и ключами (SSH, API и другими), заметки,
                блокноты, категории, теги, избранное и историю изменений.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-1">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Сохраняются все ваши записи: логины и пароли, SSH-ключи, API-ключи, карты, документы, заметки, блокноты, категории, теги, избранное и история изменений.</li>
            <li>Пароли и ключи внутри записей хранятся в копии в зашифрованном виде и расшифровываются вашим мастер-паролем.</li>
            <li>Не входят только пароль входа, ключи шифрования хранилища, сеансы и 2FA: они остаются на сервере и восстановлением не меняются.</li>
            <li>Только ваши данные. Записи других пользователей в копию не попадают.</li>
            <li>Восстановление заменит только ваши данные и не затронет других пользователей.</li>
          </ul>
          <Button onClick={() => setDialog({ kind: "create" })}>
            <DatabaseBackup /> Создать копию
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
              <Upload className="size-5" />
            </span>
            <div>
              <CardTitle>Восстановить из файла</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Загрузите JSON-файл своей копии, созданный этим приложением. Работает и тогда, когда копий на сервере ещё
                нет.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => void handleFileSelected(event)}
          />
          <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
            <Upload /> Выбрать файл копии
          </Button>
          {fileError ? (
            <p className="flex items-start gap-2 text-sm font-medium text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {fileError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {restored ? (
        <div className="flex items-start gap-2 rounded-2xl border border-border/80 bg-card px-4 py-3 text-sm shadow-[var(--shadow-soft)]">
          <RotateCcw className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            Данные восстановлены из копии <span className="font-mono text-xs">{restored.name}</span>: строк —{" "}
            {restored.rowCount}. Данные других пользователей не изменялись.
            {restored.safetyBackup ? (
              <>
                {" "}
                Перед восстановлением сохранена копия прежнего состояния{" "}
                <span className="font-mono text-xs">{restored.safetyBackup}</span>.
              </>
            ) : null}
          </span>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
              <History className="size-5" />
            </span>
            <div>
              <CardTitle>Сохранённые копии</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Здесь только ваши копии. Восстановление возвращает все ваши записи, заметки, блокноты, категории,
                теги и избранное из копии. Перед этим сервер сам сохраняет копию текущего состояния. Нужен ваш пароль
                входа.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-1">
          {loading && !backups ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-xl" />
              ))}
            </div>
          ) : error && !backups ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <AlertTriangle className="size-6 text-destructive" />
              <p className="text-sm font-semibold">{error}</p>
              <Button variant="outline" onClick={() => void load()}>
                Повторить
              </Button>
            </div>
          ) : backups && backups.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Копий пока нет. Нажмите «Создать копию» или восстановите базу из файла.
            </p>
          ) : (
            <div className="divide-y divide-border/60">
              {backups?.map((backup) => (
                <div key={backup.name} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="truncate font-mono text-xs font-semibold">{backup.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(backup.createdAt)} · {formatSize(backup.sizeBytes)} · таблиц: {backup.tableCount} ·
                      строк: {backup.rowCount}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="hidden sm:inline-flex">
                      Личная копия
                    </Badge>
                    <Button variant="outline" size="sm" asChild>
                      <a href={`/api/vault/backups/${encodeURIComponent(backup.name)}`} download>
                        <Download /> Скачать
                      </a>
                    </Button>
                    <Button variant="destructive" size="sm" onClick={() => setDialog({ kind: "restore", backup })}>
                      <RotateCcw /> Восстановить
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <ReauthDialog
        open={dialog !== null}
        passwordLabel="Пароль входа"
        passwordHint="Подтвердите свой пароль"
        title={
          dialog?.kind === "restore" || dialog?.kind === "upload"
            ? "Восстановить ваши данные?"
            : "Создать резервную копию?"
        }
        description={
          dialog?.kind === "restore" || dialog?.kind === "upload" ? (
            <>
              Все ваши текущие записи (с паролями и ключами), заметки, блокноты, категории, теги и избранное будут
              заменены содержимым копии{" "}
              <span className="font-mono text-xs">
                {dialog.kind === "restore" ? dialog.backup.name : dialog.fileName}
              </span>
              {dialog.kind === "upload" ? ` (строк: ${dialog.rowCount})` : null}. Данные других пользователей не
              изменятся. Перед восстановлением сервер сохранит страховочную копию ваших текущих данных. Копию из другого
              аккаунта или базы сервер привяжет к вашему аккаунту; такие записи могут не открыться, если ключ шифрования
              хранилища другой.
            </>
          ) : (
            "Сервер сохранит все данные вашего хранилища в защищённую папку: записи с паролями и ключами, заметки, блокноты, категории, теги, избранное и историю изменений. Пароль входа и ключи шифрования хранилища в копию не входят."
          )
        }
        confirmLabel={dialog?.kind === "restore" || dialog?.kind === "upload" ? "Восстановить" : "Создать копию"}
        destructive={dialog?.kind === "restore" || dialog?.kind === "upload"}
        onClose={() => setDialog(null)}
        onConfirm={handleConfirm}
      />
    </div>
  );
}
