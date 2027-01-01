import { expect, test, type Page } from "@playwright/test";
import { generateTotp } from "../helpers/totp";
import { resetAdminReauthLimit } from "./support";

const ADMIN = {
  username: "admin",
  login: "Login-Password-Test-2026!",
  master: "Master-Password-Test-2026!",
};

const USER = {
  username: "items.user",
  login: "Items-User-Login-2026!",
  master: "Items-User-Master-2026!",
};

const SECRETS = [
  "LoginSecret-2026!",
  "PasswordSecret-2026!",
  "ApiSecret-2026!",
  "ServerSecret-2026!",
  "BEGIN OPENSSH PRIVATE KEY",
  "DbSecret-2026!",
  "MailSecret-2026!",
  "WifiSecret-2026!",
  "RouterSecret-2026!",
  "JBSWY3DPEHPK3PXP",
  "ABCD-1234",
  "EFGH-5678",
  "4111 1111 1111 1111",
  "LICENSE-1234-5678",
  "abandon abandon abandon",
  "CloudSecret-2026!",
];

async function choose(page: Page, fieldKey: string, optionName: string) {
  await page.locator(`#item-${fieldKey}`).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}

async function selectType(page: Page, type: string) {
  await page.locator("#item-type").click();
  await page.getByTestId(`item-type-option-${type}`).click();
}

async function openNewItem(page: Page) {
  await page.getByRole("button", { name: "Добавить запись" }).first().click();
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeVisible();
}

async function saveNewItem(page: Page) {
  await page.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(page.getByRole("heading", { name: "Новая запись" })).toBeHidden({ timeout: 20_000 });
}

async function openItemView(page: Page, title: string) {
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Запись хранилища" })).toBeVisible();
  await page.getByRole("tab", { name: "Просмотр" }).click();
}

async function closeDialog(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Запись хранилища" })).toBeHidden();
}

async function unlockAfterReload(page: Page) {
  await page.reload();
  const master = page.locator("#master-password");
  const heading = page.getByRole("heading", { name: "Хранилище", exact: true });
  await expect(master.or(heading)).toBeVisible({ timeout: 30_000 });
  if (await master.isVisible().catch(() => false)) {
    await master.fill(USER.master);
    await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
  }
  await expect(heading).toBeVisible({ timeout: 30_000 });
}

test("типы записей: динамическая форма, все 16 типов, просмотр, редактирование, смена типа и шифрование", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await resetAdminReauthLimit();
  const pageErrors: string[] = [];
  const cspErrors: string[] = [];
  const consoleErrors: string[] = [];
  const itemRequestBodies: string[] = [];
  let allowNetworkError = false;
  const watch = (target: Page, sink: string[]) => {
    target.on("pageerror", (error) => sink.push(error.message));
    target.on("console", (message) => {
      if (message.type() !== "error") return;
      if (/Content Security Policy/i.test(message.text())) cspErrors.push(message.text());
      else if (allowNetworkError && /net::ERR_FAILED/.test(message.text())) return;
      else consoleErrors.push(message.text());
    });
  };
  watch(page, pageErrors);

  // Администратор создаёт пользователя.
  await page.goto("/login");
  await page.locator("#username").fill(ADMIN.username);
  await page.locator("#password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await page.locator("#master-password").fill(ADMIN.master);
  await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Здравствуйте, admin/ })).toBeVisible({ timeout: 25_000 });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Создать пользователя" }).click();
  await page.locator("#new-username").fill(USER.username);
  await page.locator("#new-admin-password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Создать и получить ссылку" }).click();
  const inviteEl = page.getByTestId("invite-url");
  await expect(inviteEl).toBeVisible();
  const inviteUrl = (await inviteEl.textContent())?.trim() ?? "";
  await page.getByRole("button", { name: "Готово" }).click();

  // Пользователь активирует аккаунт и входит.
  const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const userPage = await userContext.newPage();
  watch(userPage, pageErrors);
  userPage.on("request", (request) => {
    if (request.url().includes("/api/items") && request.method() !== "GET") {
      itemRequestBodies.push(request.postData() ?? "");
    }
  });
  await userPage.goto(inviteUrl);
  await userPage.locator("#login-password").fill(USER.login);
  await userPage.locator("#login-password-confirm").fill(USER.login);
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.locator("#master-password-confirm").fill(USER.master);
  await userPage.getByRole("button", { name: "Создать зашифрованное хранилище" }).click();
  await expect(userPage.getByRole("heading", { name: "Ваш ключ восстановления" })).toBeVisible({ timeout: 45_000 });
  await userPage.getByRole("dialog").getByRole("checkbox").click();
  await userPage.getByRole("button", { name: "Продолжить" }).click();
  await userPage.waitForURL("**/login?activated=1");
  await userPage.locator("#username").fill(USER.username);
  await userPage.locator("#password").fill(USER.login);
  await userPage.getByRole("button", { name: "Войти", exact: true }).click();
  await userPage.waitForURL("**/dashboard");
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: /Здравствуйте, items\.user/ })).toBeVisible({ timeout: 25_000 });
  await userPage.getByRole("link", { name: "Хранилище", exact: true }).first().click();
  await expect(userPage).toHaveURL(/\/vault$/);
  await expect(userPage.getByRole("heading", { name: "Хранилище", exact: true })).toBeVisible();

  // 1. Динамическая смена типов и условные поля.
  await openNewItem(userPage);
  await userPage.locator("#item-title").fill("Черновик типа");
  await selectType(userPage, "api_key");
  await expect(userPage.locator("#item-apiKey")).toBeVisible();
  await expect(userPage.locator("#item-host")).toHaveCount(0);
  await userPage.locator("#item-apiKey").fill("draft-secret");
  await choose(userPage, "authMethod", "Bearer Token");
  await expect(userPage.locator("#item-bearerToken")).toBeVisible();
  await expect(userPage.locator("#item-apiKey")).toHaveCount(0);
  await choose(userPage, "authMethod", "API Key");
  await expect(userPage.locator("#item-apiKey")).toHaveValue("draft-secret");

  await selectType(userPage, "server");
  await expect(userPage.locator("#item-host")).toBeVisible();
  await expect(userPage.locator("#item-apiKey")).toHaveCount(0);
  await choose(userPage, "connectionType", "RDP");
  await expect(userPage.locator("#item-domain")).toBeVisible();
  await expect(userPage.locator("#item-sshKeyId")).toHaveCount(0);
  await choose(userPage, "connectionType", "SSH");
  await choose(userPage, "authMethod", "SSH Private Key");
  await expect(userPage.locator("#item-sshKeyId")).toBeVisible();
  await expect(userPage.locator("#item-password")).toHaveCount(0);
  await choose(userPage, "authMethod", "Password");
  await expect(userPage.locator("#item-password")).toBeVisible();

  await selectType(userPage, "ssh_key");
  await expect(userPage.getByText("Приватный ключ", { exact: true })).toBeVisible();
  await expect(userPage.locator("#item-host")).toHaveCount(0);
  await selectType(userPage, "database");
  await expect(userPage.locator("#item-dbType")).toBeVisible();
  await choose(userPage, "dbType", "MySQL");
  await expect(userPage.locator("#item-port")).toHaveValue("3306");
  await choose(userPage, "dbType", "SQLite");
  await expect(userPage.locator("#item-host")).toHaveCount(0);
  await selectType(userPage, "secure_note");
  await expect(userPage.locator("#item-content")).toBeVisible();
  await expect(userPage.locator("#item-dbType")).toHaveCount(0);
  await selectType(userPage, "login");
  await expect(userPage.locator("#item-url")).toBeVisible();
  await expect(userPage.locator("#item-content")).toHaveCount(0);
  await selectType(userPage, "cloud");
  await expect(userPage.locator("#item-provider")).toBeVisible();
  await choose(userPage, "provider", "Microsoft Azure");
  await expect(userPage.locator("#item-tenantId")).toBeVisible();
  await expect(userPage.locator("#item-accessKeyId")).toHaveCount(0);
  await selectType(userPage, "api_key");
  await expect(userPage.locator("#item-apiKey")).toHaveValue("draft-secret");
  await selectType(userPage, "email");
  await expect(userPage.locator("#item-emailAddress")).toBeVisible();
  await selectType(userPage, "wifi");
  await expect(userPage.locator("#item-ssid")).toBeVisible();
  await selectType(userPage, "totp");
  await expect(userPage.locator("#item-secret")).toBeVisible();
  await selectType(userPage, "recovery_codes");
  await expect(userPage.getByRole("button", { name: "Добавить код" })).toBeVisible();
  await expect(userPage.locator("#item-secret")).toHaveCount(0);
  await expect(userPage.locator("#item-title")).toHaveValue("Черновик типа");
  await userPage.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeHidden();

  // 2. Создание всех 16 типов.
  await openNewItem(userPage);
  await selectType(userPage, "login");
  await userPage.locator("#item-title").fill("01 Вход");
  await userPage.locator("#item-url").fill("https://example.com");
  await userPage.locator("#item-username").fill("alice");
  await userPage.locator("#item-password").fill("LoginSecret-2026!");
  await userPage.locator("#item-email").fill("alice@example.com");
  await userPage.locator("#item-phone").fill("+79990000000");
  await userPage.getByRole("button", { name: "Добавить поле" }).click();
  await userPage.getByLabel("Название поля 1").fill("PIN");
  await userPage.getByLabel("Тип поля 1").click();
  await userPage.getByRole("option", { name: "Секрет", exact: true }).click();
  await userPage.getByLabel("Значение поля 1").fill("0012");
  await userPage.getByRole("button", { name: "Добавить поле" }).click();
  await userPage.getByLabel("Название поля 2").fill("Заметка");
  await userPage.getByLabel("Тип поля 2").click();
  await userPage.getByRole("option", { name: "Многострочный текст", exact: true }).click();
  await userPage.getByLabel("Значение поля 2").fill("строка 1\nстрока 2");
  await userPage.getByRole("button", { name: "Добавить поле" }).click();
  await userPage.getByLabel("Название поля 3").fill("Удалить");
  await userPage.getByRole("button", { name: "Удалить поле" }).last().click();
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "password");
  await userPage.locator("#item-title").fill("02 Пароль");
  await userPage.locator("#item-username").fill("bob");
  await userPage.locator("#item-password").fill("PasswordSecret-2026!");
  await userPage.locator("#item-url").fill("https://example.org");
  await userPage.locator("#item-email").fill("bob@example.org");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "api_key");
  await userPage.locator("#item-title").fill("03 API");
  await userPage.locator("#item-provider").fill("Example API");
  await userPage.locator("#item-keyName").fill("prod-key");
  await userPage.locator("#item-endpoint").fill("https://api.example.com");
  await userPage.locator("#item-apiKey").fill("ApiSecret-2026!");
  await userPage.locator("#item-tokenPrefix").fill("Bearer");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "server");
  await userPage.locator("#item-title").fill("04 Сервер");
  await userPage.locator("#item-host").fill("203.0.113.10");
  await userPage.locator("#item-username").fill("root");
  await userPage.locator("#item-password").fill("ServerSecret-2026!");
  await userPage.locator("#item-hostKeyFingerprint").fill("SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG");
  await choose(userPage, "hostKeyVerified", "Проверен пользователем");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "ssh_key");
  await userPage.locator("#item-title").fill("05 SSH-ключ");
  await userPage.getByRole("button", { name: "Показать", exact: true }).click();
  await userPage.locator("#item-privateKey").fill("-----BEGIN OPENSSH PRIVATE KEY-----\nLINE1\nLINE2\n-----END OPENSSH PRIVATE KEY-----\n");
  await userPage.locator("#item-publicKey").fill("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample user@host");
  await userPage.locator("#item-passphrase").fill("Pass Phrase 2026");
  await userPage.locator("#item-fingerprint").fill("SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG");
  await userPage.locator("#item-comment").fill("laptop");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "database");
  await userPage.locator("#item-title").fill("06 База");
  await userPage.locator("#item-host").fill("db.example.com");
  await userPage.locator("#item-database").fill("appdb");
  await userPage.locator("#item-username").fill("dbuser");
  await userPage.locator("#item-password").fill("DbSecret-2026!");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "email");
  await userPage.locator("#item-title").fill("07 Почта");
  await userPage.locator("#item-emailAddress").fill("mail@example.com");
  await userPage.locator("#item-username").fill("mailuser");
  await userPage.locator("#item-password").fill("MailSecret-2026!");
  await userPage.locator("#item-imapHost").fill("imap.example.com");
  await userPage.locator("#item-smtpHost").fill("smtp.example.com");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "wifi");
  await userPage.locator("#item-title").fill("08 Wi-Fi");
  await userPage.locator("#item-ssid").fill("HomeWiFi");
  await userPage.locator("#item-wifiPassword").fill("WifiSecret-2026!");
  await userPage.locator("#item-routerIp").fill("192.168.1.1");
  await userPage.locator("#item-adminUsername").fill("admin");
  await userPage.locator("#item-adminPassword").fill("RouterSecret-2026!");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "secure_note");
  await userPage.locator("#item-title").fill("09 Заметка");
  await userPage.locator("#item-content").fill("Секретная заметка\nстрока 2");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "totp");
  await userPage.locator("#item-title").fill("10 TOTP");
  await userPage.locator("#item-issuer").fill("GitHub");
  await userPage.locator("#item-accountName").fill("user@example.com");
  await userPage.locator("#item-secret").fill("JBSWY3DPEHPK3PXP");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "recovery_codes");
  await userPage.locator("#item-title").fill("11 Коды");
  await userPage.locator("#item-account").fill("user@example.com");
  await userPage.getByRole("button", { name: "Добавить код" }).click();
  await userPage.getByLabel("Код восстановления 1").fill("ABCD-1234");
  await userPage.getByRole("button", { name: "Добавить код" }).click();
  await userPage.getByLabel("Код восстановления 2").fill("EFGH-5678");
  await userPage.getByLabel("Код использован").first().click();
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "card");
  await userPage.locator("#item-title").fill("12 Карта");
  await userPage.locator("#item-cardholderName").fill("IVAN PETROV");
  await userPage.locator("#item-cardNumber").fill("4111 1111 1111 1111");
  await userPage.locator("#item-expiryDate").fill("12/29");
  await userPage.locator("#item-bank").fill("Test Bank");
  await userPage.locator("#item-pin").fill("1234");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "identity");
  await userPage.locator("#item-title").fill("13 Документ");
  await userPage.locator("#item-lastName").fill("Ivanov");
  await userPage.locator("#item-firstName").fill("Ivan");
  await userPage.locator("#item-middleName").fill("Ivanovich");
  await userPage.locator("#item-birthDate").fill("1990-01-01");
  await userPage.locator("#item-documentNumber").fill("1234 567890");
  await userPage.locator("#item-issuedBy").fill("MVD");
  await userPage.locator("#item-issueDate").fill("2015-01-01");
  await userPage.locator("#item-expiryDate").fill("2030-01-01");
  await userPage.locator("#item-citizenship").fill("RF");
  await userPage.locator("#item-email").fill("ivan@example.com");
  await userPage.locator("#item-phone").fill("+79990000000");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "license");
  await userPage.locator("#item-title").fill("14 Лицензия");
  await userPage.locator("#item-productName").fill("Test Product");
  await userPage.locator("#item-publisher").fill("Test Publisher");
  await userPage.locator("#item-licenseKey").fill("LICENSE-1234-5678");
  await userPage.locator("#item-registeredEmail").fill("license@example.com");
  await userPage.locator("#item-version").fill("1.0");
  await userPage.locator("#item-purchaseDate").fill("2026-01-01");
  await userPage.locator("#item-expiryDate").fill("2027-01-01");
  await userPage.locator("#item-downloadUrl").fill("https://example.com/download");
  await userPage.locator("#item-accountUrl").fill("https://example.com/account");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "crypto_wallet");
  await userPage.locator("#item-title").fill("15 Кошелёк");
  await userPage.locator("#item-network").fill("Bitcoin");
  await userPage.locator("#item-publicAddress").fill("bc1qexample");
  await userPage.getByRole("button", { name: "Показать", exact: true }).click();
  await userPage.locator("#item-seedPhrase").fill("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
  await userPage.locator("#item-derivationPath").fill("m/44'/0'/0'/0/0");
  await saveNewItem(userPage);

  await openNewItem(userPage);
  await selectType(userPage, "cloud");
  await userPage.locator("#item-title").fill("16 Облако");
  await userPage.locator("#item-accountId").fill("123456789012");
  await userPage.locator("#item-region").fill("us-east-1");
  await userPage.locator("#item-accessKeyId").fill("AKIAEXAMPLE");
  await userPage.locator("#item-secretAccessKey").fill("CloudSecret-2026!");
  await userPage.locator("#item-consoleUrl").fill("https://console.aws.amazon.com");
  await userPage.locator("#item-expirationDate").fill("2027-01-01");
  await saveNewItem(userPage);

  // 3. Перезагрузка, расшифровка и просмотр каждой записи.
  await unlockAfterReload(userPage);
  const titles = [
    "01 Вход",
    "02 Пароль",
    "03 API",
    "04 Сервер",
    "05 SSH-ключ",
    "06 База",
    "07 Почта",
    "08 Wi-Fi",
    "09 Заметка",
    "10 TOTP",
    "11 Коды",
    "12 Карта",
    "13 Документ",
    "14 Лицензия",
    "15 Кошелёк",
    "16 Облако",
  ];
  for (const title of titles) {
    await expect(userPage.getByText(title, { exact: true }).first()).toBeVisible();
  }

  const checks: Array<[string, Array<string | RegExp>]> = [
    ["01 Вход", ["https://example.com", "alice", "alice@example.com", "PIN", "Заметка", /строка 1/]],
    ["02 Пароль", ["bob", "https://example.org", "bob@example.org", "Пароль"]],
    ["03 API", ["Example API", "prod-key", "https://api.example.com", "Bearer", "API Key"]],
    ["04 Сервер", ["203.0.113.10", "root", "Проверен пользователем", "Host Key Fingerprint"]],
    ["05 SSH-ключ", ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample user@host", "SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG", "Приватный ключ", "laptop"]],
    ["06 База", ["db.example.com", "appdb", "dbuser", "PostgreSQL"]],
    ["07 Почта", ["mail@example.com", "imap.example.com", "smtp.example.com", "SSL/TLS"]],
    ["08 Wi-Fi", ["HomeWiFi", "192.168.1.1", "WPA2-Personal", "admin"]],
    ["09 Заметка", [/Секретная заметка/, /строка 2/]],
    ["10 TOTP", ["GitHub", "user@example.com", "TOTP Secret (Base32)", "SHA1"]],
    ["11 Коды", ["user@example.com", "Использован", "Не использован"]],
    ["12 Карта", ["IVAN PETROV", "12/29", "Test Bank", "Номер карты"]],
    ["13 Документ", ["Ivanov", "Ivan", "1234 567890", "Паспорт"]],
    ["14 Лицензия", ["Test Product", "Test Publisher", "License Key", "1.0"]],
    ["15 Кошелёк", ["Bitcoin", "bc1qexample", "m/44'/0'/0'/0/0", "Seed Phrase"]],
    ["16 Облако", ["AWS", "AKIAEXAMPLE", "us-east-1", "Secret Access Key"]],
  ];
  for (const [title, expected] of checks) {
    await openItemView(userPage, title);
    for (const text of expected) {
      await expect(userPage.getByText(text, typeof text === "string" ? { exact: true } : undefined).first()).toBeVisible();
    }
    if (title === "01 Вход") {
      await expect(userPage.getByText("LoginSecret-2026!", { exact: true })).toHaveCount(0);
      await expect(userPage.getByText("0012", { exact: true })).toHaveCount(0);
    }
    if (title === "10 TOTP") {
      const codeEl = userPage.getByTestId("totp-code");
      await expect(codeEl).toHaveText(/^\d{6}$/);
      await expect(userPage.getByTestId("totp-timer")).toContainText(/Следующий код через \d+ с/);
      const shownCode = await codeEl.innerText();
      const now = Date.now();
      const candidates = [now - 2000, now, now + 2000].map((time) => generateTotp("JBSWY3DPEHPK3PXP", time));
      expect(candidates).toContain(shownCode);
      await expect(userPage.getByText("JBSWY3DPEHPK3PXP", { exact: true })).toHaveCount(0);
    }
    if (title === "11 Коды") {
      await userPage.getByRole("button", { name: "Показать код" }).first().click();
      await expect(userPage.getByText("ABCD-1234", { exact: true })).toBeVisible();
    }
    await closeDialog(userPage);
  }

  // 4. Редактирование и повторное сохранение.
  await userPage.getByText("04 Сервер", { exact: true }).first().click();
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeVisible();
  await userPage.locator("#item-title").fill("04 Сервер (изм.)");
  await userPage.locator("#item-port").fill("2222");
  await choose(userPage, "authMethod", "SSH Private Key");
  await userPage.locator("#item-sshKeyId").click();
  await userPage.getByRole("option", { name: /05 SSH-ключ/ }).click();
  await userPage.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeHidden({ timeout: 20_000 });

  // 5. Смена типа существующей записи: подтверждение, сохранение общих полей и удаление старых специальных полей.
  await userPage.getByText("02 Пароль", { exact: true }).first().click();
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeVisible();
  await selectType(userPage, "secure_note");
  await expect(userPage.getByRole("alertdialog")).toBeVisible();
  await expect(userPage.getByRole("alertdialog")).toContainText("Специальные поля предыдущего типа не будут перенесены");
  await userPage.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(userPage.locator("#item-password")).toBeVisible();
  await selectType(userPage, "secure_note");
  await userPage.getByRole("button", { name: "Изменить тип", exact: true }).click();
  await expect(userPage.locator("#item-content")).toBeVisible();
  await expect(userPage.locator("#item-password")).toHaveCount(0);
  await userPage.locator("#item-content").fill("Перенесено в заметку");
  await userPage.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeHidden({ timeout: 20_000 });

  await unlockAfterReload(userPage);
  await openItemView(userPage, "04 Сервер (изм.)");
  await expect(userPage.getByText("2222", { exact: true })).toBeVisible();
  await expect(userPage.getByRole("dialog").getByText("SSH Private Key", { exact: true })).toBeVisible();
  await expect(userPage.getByRole("dialog").getByText("05 SSH-ключ", { exact: true })).toBeVisible();
  await closeDialog(userPage);
  await openItemView(userPage, "02 Пароль");
  await expect(userPage.getByText("Перенесено в заметку", { exact: true })).toBeVisible();
  await expect(userPage.getByText("PasswordSecret-2026!", { exact: true })).toHaveCount(0);
  await closeDialog(userPage);

  // 6. Секреты не попадают в сетевые запросы, ответ синхронизации и localStorage.
  const syncResponse = await userPage.request.get("/api/vault/sync");
  expect(syncResponse.ok()).toBeTruthy();
  const syncBody = await syncResponse.text();
  const requestText = itemRequestBodies.join("\n");
  const storage = await userPage.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  for (const secret of SECRETS) {
    expect(requestText, `request body leaks ${secret}`).not.toContain(secret);
    expect(syncBody, `sync response leaks ${secret}`).not.toContain(secret);
    expect(storage, `web storage leaks ${secret}`).not.toContain(secret);
  }
  expect(requestText).toContain("ciphertext");

  // 7. Ошибки валидации не закрывают форму и не показывают секреты.
  await openNewItem(userPage);
  await selectType(userPage, "card");
  await userPage.locator("#item-title").fill("Ошибка валидации");
  await userPage.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(userPage.getByText("Заполните поле «Имя владельца»", { exact: true })).toBeVisible();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await userPage.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeHidden();

  // 8. Ошибка сети при сохранении: форма остаётся открытой, данные не теряются.
  await openNewItem(userPage);
  await selectType(userPage, "login");
  await userPage.locator("#item-title").fill("Сетевая ошибка");
  await userPage.locator("#item-password").fill("NetErrorSecret-2026!");
  await userPage.route("**/api/items", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  allowNetworkError = true;
  await userPage.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(userPage.getByText("Нет соединения с сервером").first()).toBeVisible({ timeout: 10_000 });
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await expect(userPage.locator("#item-title")).toHaveValue("Сетевая ошибка");
  await userPage.unroute("**/api/items");
  allowNetworkError = false;
  await userPage.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeHidden();

  // 9. Светлая и тёмная темы.
  await userPage.getByRole("button", { name: "Сменить тему" }).click();
  await userPage.getByRole("menuitem", { name: "Тёмная", exact: true }).click();
  await expect(userPage.locator("html")).toHaveClass(/dark/);
  await userPage.getByRole("button", { name: "Сменить тему" }).click();
  await userPage.getByRole("menuitem", { name: "Светлая", exact: true }).click();
  await expect(userPage.locator("html")).not.toHaveClass(/dark/);

  // 10. Мобильная ширина: форма и динамические поля доступны.
  await userPage.setViewportSize({ width: 390, height: 844 });
  await openNewItem(userPage);
  await selectType(userPage, "server");
  await expect(userPage.locator("#item-host")).toBeVisible();
  await expect(userPage.locator("#item-type")).toBeVisible();
  const dialogBox = await userPage.getByRole("dialog").boundingBox();
  expect(dialogBox?.width ?? 0).toBeLessThanOrEqual(390);
  await userPage.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeHidden();
  await userPage.setViewportSize({ width: 1440, height: 900 });

  await userContext.close();
  expect(cspErrors, "CSP violations").toEqual([]);
  expect(pageErrors, "Uncaught page errors").toEqual([]);
  expect(consoleErrors, "Console errors").toEqual([]);
});
