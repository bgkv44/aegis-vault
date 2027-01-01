import { expect, test, type Browser, type Page } from "@playwright/test";
import { resetAdminReauthLimit } from "./support";

const ADMIN = {
  username: "admin",
  login: "Login-Password-Test-2026!",
  master: "Master-Password-Test-2026!",
};

type CdpClient = {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
};

function watch(page: Page, errors: string[]) {
  page.on("pageerror", (error) => errors.push(error.message));
}

async function adminInvite(
  browser: Browser,
  username: string,
  errors: string[],
): Promise<{ inviteUrl: string; page: Page; close: () => Promise<void> }> {
  await resetAdminReauthLimit();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  watch(page, errors);
  await page.goto("/login");
  await page.locator("#username").fill(ADMIN.username);
  await page.locator("#password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await page.locator("#master-password").fill(ADMIN.master);
  await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Здравствуйте, admin/ })).toBeVisible({ timeout: 25_000 });

  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Пользователи", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Создать пользователя" }).click();
  await page.locator("#new-username").fill(username);
  await page.locator("#new-admin-password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Создать и получить ссылку" }).click();
  const inviteEl = page.getByTestId("invite-url");
  await expect(inviteEl).toBeVisible();
  const inviteUrl = (await inviteEl.textContent())?.trim() ?? "";
  expect(inviteUrl).toContain("/invite/");
  await page.getByRole("button", { name: "Готово" }).click();
  return { inviteUrl, page, close: () => context.close() };
}

async function login(page: Page, username: string, password: string) {
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL("**/dashboard");
}

async function unlockWithMaster(page: Page, master: string) {
  await expect(page.locator("#master-password")).toBeVisible();
  await page.locator("#master-password").fill(master);
  await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Меню пользователя" }).click();
  await page.getByRole("menuitem", { name: "Выйти из аккаунта" }).click();
  await page.waitForURL("**/login");
}

async function openViaNav(page: Page, name: string, url: RegExp) {
  await page.getByRole("link", { name, exact: true }).first().click();
  await expect(page).toHaveURL(url);
}

test("B–G: галочка «Запомнить это устройство» включает автозапуск только в этом профиле; другое устройство, очистка данных, отзыв, смена мастер-пароля и recovery с повторной регистрацией работают безопасно", async ({ browser }) => {
  test.setTimeout(260_000);
  const errors: string[] = [];
  const user = {
    username: `trusted.on.${test.info().project.name}`,
    login: "Trusted-On-Login-2026!",
    master: "Trusted-On-Master-2026!",
  };
  const newMaster = "Trusted-On-New-Master-2026!";
  const admin = await adminInvite(browser, user.username, errors);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  watch(page, errors);
  await page.goto(admin.inviteUrl);
  await expect(page.getByRole("heading", { name: /Добро пожаловать, trusted\.on/ })).toBeVisible();
  await page.locator("#login-password").fill(user.login);
  await page.locator("#login-password-confirm").fill(user.login);
  const checkbox = page.locator("#remember-device");
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  // Галочка не пропускает обязательное создание мастер-пароля.
  await page.getByRole("button", { name: "Создать зашифрованное хранилище" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Мастер-пароль должен быть не короче" })).toBeVisible();
  await page.locator("#master-password").fill(user.master);
  await page.locator("#master-password-confirm").fill(user.master);
  await page.getByRole("button", { name: "Создать зашифрованное хранилище" }).click();
  await expect(page.getByRole("heading", { name: "Ваш ключ восстановления" })).toBeVisible({ timeout: 45_000 });
  const recoveryKey = (await page.locator("p.break-all.font-mono").textContent())?.trim() ?? "";
  expect(recoveryKey).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){13}$/);
  await page.getByRole("dialog").getByRole("checkbox").click();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await page.waitForURL("**/login?activated=1");

  // B: вход после активации открывает хранилище автоматически, без формы мастер-пароля.
  await login(page, user.username, user.login);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#master-password")).toHaveCount(0);

  // В IndexedDB сохраняются только неэкспортируемые CryptoKey и несекретные метаданные.
  const localState = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("aegis-trusted-devices");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
      const request = db.transaction("credentials", "readonly").objectStore("credentials").getAll();
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
      request.onerror = () => reject(request.error);
    });
    const record = records[0]!;
    const signingKey = record.signingKey as CryptoKey;
    const unlockKey = record.unlockKey as CryptoKey;
    async function exportable(key: CryptoKey): Promise<boolean> {
      try {
        await crypto.subtle.exportKey("raw", key);
        return true;
      } catch {
        return false;
      }
    }
    return {
      keys: Object.keys(record).sort(),
      hasDeviceId: typeof record.deviceId === "string",
      hasPublicKey: typeof record.publicKey === "string",
      signingIsKey: signingKey instanceof CryptoKey,
      unlockIsKey: unlockKey instanceof CryptoKey,
      signingExtractable: signingKey.extractable,
      unlockExtractable: unlockKey.extractable,
      signingExportable: await exportable(signingKey),
      unlockExportable: await exportable(unlockKey),
      localStorageValues: JSON.stringify(localStorage),
      sessionStorageValues: JSON.stringify(sessionStorage),
    };
  });
  expect(localState.keys).toEqual(["createdAt", "deviceId", "key", "name", "publicKey", "signingKey", "unlockKey", "userId", "vaultId"]);
  expect(localState.hasDeviceId).toBe(true);
  expect(localState.hasPublicKey).toBe(true);
  expect(localState.signingIsKey).toBe(true);
  expect(localState.unlockIsKey).toBe(true);
  expect(localState.signingExtractable).toBe(false);
  expect(localState.unlockExtractable).toBe(false);
  expect(localState.signingExportable).toBe(false);
  expect(localState.unlockExportable).toBe(false);
  expect(localState.localStorageValues).not.toContain(user.master);
  expect(localState.sessionStorageValues).not.toContain(user.master);

  // Без галочки в другом профиле устройства нет; ниже C–F проверяют остальные сценарии.
  await openViaNav(page, "Безопасность", /\/security$/);
  await expect(page.getByTestId("trusted-device-status")).toContainText("Автоматическая разблокировка включена для этого устройства.");

  // Создаём запись, чтобы проверить её сохранность после смены мастер-пароля.
  await openViaNav(page, "Хранилище", /\/vault$/);
  await page.getByRole("button", { name: "Добавить запись" }).first().click();
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await page.locator("#item-title").fill("Trusted Item");
  await page.locator("#item-password").fill("Trusted-Item-Secret-2026!");
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeHidden();
  await expect(page.getByText("Trusted Item").first()).toBeVisible();

  // Повторный выход и вход в том же профиле снова разблокируют хранилище автоматически.
  await logout(page);
  await login(page, user.username, user.login);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#master-password")).toHaveCount(0);

  // C: другой браузерный профиль не имеет ключей устройства и требует мастер-пароль.
  const otherContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const otherPage = await otherContext.newPage();
  watch(otherPage, errors);
  await otherPage.goto("/login");
  await login(otherPage, user.username, user.login);
  await expect(otherPage.locator("#master-password")).toBeVisible();
  await unlockWithMaster(otherPage, user.master);
  await expect(otherPage.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 25_000 });
  await otherContext.close();

  // D: очистка данных сайта удаляет локальные ключи устройства — снова нужен мастер-пароль.
  if (browser.browserType().name() === "chromium") {
    const cdp = (await context.newCDPSession(page)) as unknown as CdpClient;
    await cdp.send("Storage.clearDataForOrigin", {
      origin: "http://localhost:3100",
      storageTypes: "all",
    });
    await page.goto("/login");
  } else {
    await context.clearCookies();
    await page.goto("/login");
    await page.evaluate(async () => {
      localStorage.clear();
      sessionStorage.clear();
      await new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase("aegis-trusted-devices");
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
        request.onblocked = () => resolve();
      });
    });
    await page.reload();
  }
  await login(page, user.username, user.login);
  await expect(page.locator("#master-password")).toBeVisible();
  await unlockWithMaster(page, user.master);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 25_000 });

  // E: повторная регистрация устройства и его отзыв запрещают автозапуск.
  await openViaNav(page, "Безопасность", /\/security$/);
  const status = page.getByTestId("trusted-device-status");
  await expect(status).toContainText("Требуется мастер-пароль.");
  await page.getByRole("button", { name: "Запомнить это устройство", exact: true }).click();
  await expect(status).toContainText("Автоматическая разблокировка включена для этого устройства.", { timeout: 20_000 });
  const currentRow = page.locator("li", { hasText: "это устройство" });
  await expect(currentRow).toBeVisible();
  await currentRow.getByRole("button", { name: "Отозвать", exact: true }).click();
  const revokeDialog = page.getByRole("alertdialog");
  await expect(revokeDialog).toBeVisible();
  await revokeDialog.getByRole("button", { name: "Отозвать устройство" }).click();
  await expect(status).toContainText("Требуется мастер-пароль.", { timeout: 20_000 });

  await logout(page);
  await login(page, user.username, user.login);
  await expect(page.locator("#master-password")).toBeVisible();
  await unlockWithMaster(page, user.master);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 25_000 });

  // F: смена мастер-пароля не повреждает существующие записи.
  await openViaNav(page, "Безопасность", /\/security$/);
  await page.locator("#master-current").fill(user.master);
  await page.locator("#master-login-password").fill(user.login);
  await page.locator("#master-new").fill(newMaster);
  await page.locator("#master-confirm").fill(newMaster);
  await page.getByRole("button", { name: "Изменить мастер-пароль" }).click();
  await expect(page.getByText("Мастер-пароль изменён").first()).toBeVisible({ timeout: 25_000 });

  await logout(page);
  await login(page, user.username, user.login);
  await expect(page.locator("#master-password")).toBeVisible();
  await unlockWithMaster(page, newMaster);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 25_000 });
  await openViaNav(page, "Хранилище", /\/vault$/);
  await expect(page.getByText("Trusted Item").first()).toBeVisible({ timeout: 25_000 });

  // G: admin-assisted recovery revokes all trusted devices; the current device can be re-enrolled.
  await openViaNav(page, "Безопасность", /\/security$/);
  const deviceStatus = page.getByTestId("trusted-device-status");
  await expect(deviceStatus).toContainText("Требуется мастер-пароль.");
  await page.getByRole("button", { name: "Запомнить это устройство", exact: true }).click();
  await expect(deviceStatus).toContainText("Автоматическая разблокировка включена для этого устройства.", { timeout: 20_000 });

  await admin.page.locator("tr", { hasText: user.username }).getByRole("button", { name: `Действия для ${user.username}` }).click();
  await admin.page.getByRole("menuitem", { name: "Восстановление доступа" }).click();
  await expect(admin.page.getByRole("heading", { name: `Восстановление доступа — ${user.username}` })).toBeVisible();
  await admin.page.getByRole("button", { name: "Инициировать восстановление" }).click();
  await admin.page.locator("#recovery-admin-password").fill(ADMIN.login);
  await admin.page.getByRole("button", { name: "Подтвердить и создать заявку" }).click();
  await expect(admin.page.getByText("Запрос на восстановление создан").first()).toBeVisible();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();

  // Lock the vault without reloading so the pending recovery form appears on the lock screen.
  await page.getByRole("button", { name: "Заблокировать хранилище" }).click();
  await expect(page.getByRole("heading", { name: /Восстановление доступа|Хранилище заблокировано/ })).toBeVisible();
  await expect(page.getByText("Администратор инициировал восстановление доступа").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Подтвердить и продолжить" }).click();
  await page.locator("#recovery-login-password").fill(user.login);
  await page.getByRole("button", { name: "Подтвердить личность" }).click();
  await expect(page.locator("#recovery-key")).toBeVisible();
  await page.locator("#recovery-key").fill(recoveryKey);
  await page.getByRole("button", { name: "Проверить ключ локально" }).click();
  await expect(page.getByText("Ключ восстановления подошёл").first()).toBeVisible({ timeout: 20_000 });
  const recoveredMaster = "Trusted-On-Recovered-Master-2026!";
  await page.locator("#recovery-new-master").fill(recoveredMaster);
  await page.locator("#recovery-confirm-master").fill(recoveredMaster);
  await page.getByRole("button", { name: "Завершить восстановление" }).click();
  await expect(page.getByText("Доступ к хранилищу восстановлен").first()).toBeVisible({ timeout: 30_000 });

  // All server devices are revoked and the local credential is removed.
  await openViaNav(page, "Безопасность", /\/security$/);
  await expect(page.getByTestId("trusted-device-status")).toContainText("Требуется мастер-пароль.");
  const devicesAfterRecovery = await page.evaluate(async () => {
    const response = await fetch("/api/account/devices");
    const payload = (await response.json()) as { devices: Array<{ status: string }> };
    return payload.devices;
  });
  expect(devicesAfterRecovery.length).toBeGreaterThanOrEqual(2);
  expect(devicesAfterRecovery.every((device) => device.status === "revoked")).toBe(true);
  const localCredentialCount = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("aegis-trusted-devices");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return await new Promise<number>((resolve, reject) => {
      const request = db.transaction("credentials", "readonly").objectStore("credentials").getAll();
      request.onsuccess = () => resolve(request.result.length);
      request.onerror = () => reject(request.error);
    });
  });
  expect(localCredentialCount).toBe(0);

  // Re-enrollment after recovery works and existing encrypted data stays intact.
  await page.getByRole("button", { name: "Запомнить это устройство", exact: true }).click();
  await expect(page.getByTestId("trusted-device-status")).toContainText("Автоматическая разблокировка включена для этого устройства.", { timeout: 20_000 });
  await logout(page);
  await login(page, user.username, user.login);
  await expect(page.getByRole("heading", { name: /Здравствуйте, trusted\.on/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#master-password")).toHaveCount(0);
  await openViaNav(page, "Хранилище", /\/vault$/);
  await expect(page.getByText("Trusted Item").first()).toBeVisible({ timeout: 25_000 });

  expect(errors).toEqual([]);
  await context.close();
  await admin.close();
});
