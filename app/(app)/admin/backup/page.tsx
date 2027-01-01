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
import { apiFetch, apiFetchBlob, errorMessage } from "@/lib/client-api";
import { formatDateTime } from "@/lib/utils";

type StoredBackup = {
  name: string;
  createdAt: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
};

type BackupFile = {
  format: "aegis-vault-backup";
  version: 1;
  createdAt: string;
  appVersion?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
};

type DialogState =
  | { kind: "create" }
  | { kind: "download"; backup: StoredBackup }
  | { kind: "restore"; backup: StoredBackup }
  | { kind: "upload"; fileName: string; backup: BackupFile; rowCount: number }
  | null;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export default function AdminBackupPage() {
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
      const result = await apiFetch<{ backups: StoredBackup[] }>("/api/admin/backup");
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
      (parsed as Partial<BackupFile>).format !== "aegis-vault-backup" ||
      (parsed as Partial<BackupFile>).version !== 1 ||
      !(parsed as Partial<BackupFile>).tables ||
      typeof (parsed as Partial<BackupFile>).tables !== "object" ||
      Array.isArray((parsed as Partial<BackupFile>).tables)
    ) {
      setFileError("Файл не является корректной резервной копией Aegis Vault");
      return;
    }
    const backup = parsed as BackupFile;
    const rowCount = Object.values(backup.tables).reduce(
      (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
      0,
    );
    setDialog({ kind: "upload", fileName: file.name, backup, rowCount });
  };

  const handleConfirm = async (adminPassword: string) => {
    if (!dialog) return;
    if (dialog.kind === "download") {
      const blob = await apiFetchBlob(`/api/admin/backup/${encodeURIComponent(dialog.backup.name)}`, {
        method: "POST",
        body: { adminPassword },
      });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = dialog.backup.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setDialog(null);
      toast.success("Резервная копия скачана");
      return;
    }
    if (dialog.kind === "create") {
      await apiFetch<{ ok: boolean }>("/api/admin/backup", {
        method: "POST",
        body: { adminPassword },
      });
      setDialog(null);
      toast.success("Резервная копия базы данных создана");
      setRestored(null);
      await load(true);
      return;
    }
    const result =
      dialog.kind === "restore"
        ? await apiFetch<{
            ok: boolean;
            restoredTables: string[];
            rowCount: number;
            name: string;
            safetyBackup?: string;
          }>(`/api/admin/backup/${encodeURIComponent(dialog.backup.name)}/restore`, {
            method: "POST",
            body: { adminPassword },
          })
        : await apiFetch<{
            ok: boolean;
            restoredTables: string[];
            rowCount: number;
            safetyBackup?: string;
          }>("/api/admin/backup/restore", {
            method: "POST",
            body: { adminPassword, backup: dialog.backup },
          });
    const restoredName = dialog.kind === "restore" ? dialog.backup.name : dialog.fileName;
    setDialog(null);
    setRestored({
      name: restoredName,
      rowCount: result.rowCount,
      restoredTables: result.restoredTables.length,
      safetyBackup: result.safetyBackup,
    });
    toast.success("База данных восстановлена из резервной копии");
    await load(true);
  };

  const reauth = !dialog
    ? null
    : dialog.kind === "download"
      ? {
          title: "Скачать резервную копию?",
          description: (
            <>
              Файл <span className="font-mono text-xs">{dialog.backup.name}</span> будет расшифрован и скачан как JSON.
              В нём хеши паролей входа и 2FA-секреты. Храните его в защищённом месте.
            </>
          ),
          confirmLabel: "Скачать",
          destructive: false,
        }
      : dialog.kind === "create"
        ? {
            title: "Создать резервную копию?",
            description:
              "Сервер сохранит полную копию всех таблиц в папку backups. Файл на сервере зашифрован отдельным ключом.",
            confirmLabel: "Создать копию",
            destructive: false,
          }
        : {
            title: "Восстановить базу данных?",
            description: (
              <>
                Все текущие данные будут заменены содержимым копии{" "}
                <span className="font-mono text-xs">
                  {dialog.kind === "restore" ? dialog.backup.name : dialog.fileName}
                </span>
                {dialog.kind === "upload" ? ` (строк: ${dialog.rowCount})` : null}. Пользователи, сессии и записи,
                созданные после этой копии, будут потеряны. Перед восстановлением сервер сохранит страховочную копию текущей
                базы. Текущий сеанс может завершиться, если его нет в копии.
              </>
            ),
            confirmLabel: "Восстановить",
            destructive: true,
          };

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Администрирование"
        title="Резервные копии"
        description="Создание, скачивание и восстановление полной копии базы данных PostgreSQL. Файлы копий на сервере хранятся в папке backups в зашифрованном виде (AES-256-GCM) с отдельным ключом."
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
              <CardTitle>Создать копию базы данных</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Сохраняет все таблицы базы в зашифрованный файл на сервере. Копию можно скачать и восстановить в один клик. Без отдельного ключа шифрования файл на диске не читается.
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-1">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Пользователи, сессии, приглашения и настройки политик.</li>
            <li>Зашифрованные записи, заметки, категории, теги и конверты ключей.</li>
            <li>Журналы аудита и событий безопасности.</li>
          </ul>
          <Button onClick={() => setDialog({ kind: "create" })}>
            <DatabaseBackup /> Создать копию базы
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
                Загрузите JSON-файл копии, созданный этим приложением. Работает и на новом сервере, где копий ещё нет.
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
            База восстановлена из копии <span className="font-mono text-xs">{restored.name}</span>: таблиц —{" "}
            {restored.restoredTables}, строк — {restored.rowCount}.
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
                Восстановление заменяет все данные текущей базы содержимым выбранной копии. Перед этим сервер сам
                сохраняет копию текущего состояния, чтобы отменить действие. Нужен пароль администратора.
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
              Копий пока нет. Нажмите «Создать копию базы».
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
                      Сервер
                    </Badge>
                    <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "download", backup })}>
                      <Download /> Скачать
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
        open={reauth !== null}
        title={reauth?.title ?? ""}
        description={reauth?.description ?? ""}
        confirmLabel={reauth?.confirmLabel}
        destructive={reauth?.destructive}
        onClose={() => setDialog(null)}
        onConfirm={handleConfirm}
      />
    </div>
  );
}
