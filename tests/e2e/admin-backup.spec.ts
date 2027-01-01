import { expect, test, type Download, type Page } from "@playwright/test";
import { readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { resetAdminReauthLimit } from "./support";

const ADMIN = {
  username: "admin",
  login: "Login-Password-Test-2026!",
  master: "Master-Password-Test-2026!",
};

const WRONG_PASSWORD = "Wrong-Admin-Password-2026!";
const DOWNLOAD_ACTION = "admin.database_backup_downloaded";
const DOWNLOAD_LABEL = "Скачана резервная копия базы";
const backupsDir = path.join(process.cwd(), "backups");

async function listBackupFiles(): Promise<string[]> {
  return readdir(backupsDir).catch(() => []);
}

async function removeBackupFile(name: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await unlink(path.join(backupsDir, name));
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function readDownloadAuditCount(page: Page): Promise<number> {
  const response = await page.request.get(`/api/admin/audit?action=${DOWNLOAD_ACTION}&pageSize=100`);
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { total: number; logs: Array<{ action: string }> };
  expect(body.logs.every((log) => log.action === DOWNLOAD_ACTION)).toBe(true);
  return body.total;
}

test("админская резервная копия: неверный пароль, скачивание после подтверждения и запись в аудите", async ({ page }) => {
  test.setTimeout(180_000);
  await resetAdminReauthLimit();

  const pageErrors: string[] = [];
  const cspErrors: string[] = [];
  const consoleErrors: string[] = [];
  const downloads: Download[] = [];
  const forbiddenErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/Content Security Policy/i.test(text)) cspErrors.push(text);
    else if (/status of 403 \(Forbidden\)/.test(text)) forbiddenErrors.push(text);
    else consoleErrors.push(text);
  });
  page.on("download", (download) => downloads.push(download));

  const existingBackups = new Set(await listBackupFiles());

  try {
    // 1. Вход администратора и разблокировка хранилища.
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
    await page.locator("#username").fill(ADMIN.username);
    await page.locator("#password").fill(ADMIN.login);
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await page.waitForURL("**/dashboard");
    await page.locator("#master-password").fill(ADMIN.master);
    await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Здравствуйте, admin/ })).toBeVisible({ timeout: 25_000 });

    // 2. Создание копии на сервере через интерфейс с подтверждением пароля.
    await page.goto("/admin/backup");
    await expect(page.getByRole("heading", { name: "Резервные копии", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Создать копию базы" }).click();
    const createDialog = page.getByRole("alertdialog");
    await expect(createDialog).toBeVisible();
    await createDialog.locator("#reauth-admin-password").fill(ADMIN.login);
    const [createResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/admin/backup",
      ),
      createDialog.getByRole("button", { name: "Создать копию", exact: true }).click(),
    ]);
    expect(createResponse.status()).toBe(201);
    const created = (await createResponse.json()) as { backup: { name: string } };
    const backupName = created.backup.name;
    expect(backupName).toMatch(/^aegis-vault-backup-.*\.json$/);
    await expect(createDialog).toBeHidden();
    await expect(page.getByText("Резервная копия базы данных создана").first()).toBeVisible();

    const backupRow = page.locator("div.divide-y > div").filter({ hasText: backupName });
    await expect(backupRow).toBeVisible();

    // 3. Неверный пароль: скачивание отклонено, файл не получен, запись в аудите не появилась.
    const auditBefore = await readDownloadAuditCount(page);
    await backupRow.getByRole("button", { name: "Скачать", exact: true }).click();
    const downloadDialog = page.getByRole("alertdialog");
    await expect(downloadDialog).toBeVisible();
    await expect(downloadDialog.getByText("Скачать резервную копию?")).toBeVisible();
    await downloadDialog.locator("#reauth-admin-password").fill(WRONG_PASSWORD);
    const [wrongResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === `/api/admin/backup/${backupName}`,
      ),
      downloadDialog.getByRole("button", { name: "Скачать", exact: true }).click(),
    ]);
    expect(wrongResponse.status()).toBe(403);
    const wrongBody = (await wrongResponse.json()) as { error?: { code?: string } };
    expect(wrongBody.error?.code).toBe("REAUTH_REQUIRED");
    await expect(downloadDialog.getByRole("alert")).toContainText("Подтвердите действие паролем входа");
    await expect(downloadDialog).toBeVisible();
    expect(downloads).toEqual([]);
    expect(await readDownloadAuditCount(page)).toBe(auditBefore);

    // 4. Верный пароль: копия расшифровывается и скачивается как JSON.
    await downloadDialog.locator("#reauth-admin-password").fill(ADMIN.login);
    const [download, okResponse] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === `/api/admin/backup/${backupName}`,
      ),
      downloadDialog.getByRole("button", { name: "Скачать", exact: true }).click(),
    ]);
    expect(okResponse.status()).toBe(200);
    expect(okResponse.headers()["content-disposition"]).toContain(`filename="${backupName}"`);
    expect(download.suggestedFilename()).toBe(backupName);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const downloadedText = await readFile(downloadPath!, "utf8");
    const downloaded = JSON.parse(downloadedText) as {
      format?: string;
      version?: number;
      tables?: Record<string, unknown[]>;
    };
    expect(downloaded.format).toBe("aegis-vault-backup");
    expect(downloaded.version).toBe(1);
    expect(Object.keys(downloaded.tables ?? {})).not.toContain("session");
    expect(downloaded.tables?.user?.length ?? 0).toBeGreaterThan(0);
    expect(downloadedText).not.toContain("session_token");
    await expect(downloadDialog).toBeHidden();
    await expect(page.getByText("Резервная копия скачана").first()).toBeVisible();
    expect(downloads).toHaveLength(1);
    expect(await readDownloadAuditCount(page)).toBe(auditBefore + 1);

    // 5. Журнал аудита показывает запись о скачивании от администратора.
    await page.goto("/admin/audit");
    await expect(page.getByRole("heading", { name: "Журнал событий" })).toBeVisible();
    await page.getByRole("combobox", { name: "Фильтр по событию" }).click();
    const filteredAudit = page.waitForResponse(
      (response) => response.url().includes("/api/admin/audit?") && response.url().includes(`action=${DOWNLOAD_ACTION}`),
    );
    await page.getByRole("option", { name: DOWNLOAD_LABEL, exact: true }).click();
    expect((await filteredAudit).status()).toBe(200);
    const auditRows = page.locator("table tbody tr").filter({ hasText: DOWNLOAD_LABEL });
    await expect(auditRows).toHaveCount(auditBefore + 1);
    await expect(auditRows.first()).toContainText("admin");
    await expect(auditRows.first()).toContainText("database");
  } finally {
    for (const file of await listBackupFiles()) {
      if (!existingBackups.has(file)) await removeBackupFile(file);
    }
  }

  expect(cspErrors, "CSP violations").toEqual([]);
  expect(pageErrors, "Uncaught page errors").toEqual([]);
  expect(consoleErrors, "Console errors").toEqual([]);
  // Only the deliberate wrong-password attempt yields one 403 resource message in the browser console.
  expect(forbiddenErrors).toHaveLength(1);
});
