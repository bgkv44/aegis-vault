import { expect, test } from "@playwright/test";

const ADMIN = {
  username: "admin",
  login: "Login-Password-Test-2026!",
};

const USER = {
  username: "e2e.passkey",
  login: "E2E-Passkey-Login-2026!",
  master: "E2E-Passkey-Master-2026!",
};

type CdpClient = {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
};

test("passkey: регистрация через виртуальный аутентификатор и вход без пароля", async ({ browser }) => {
  const pageErrors: string[] = [];
  const cspErrors: string[] = [];
  const watch = (target: import("@playwright/test").Page) => {
    target.on("pageerror", (error) => pageErrors.push(error.message));
    target.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) cspErrors.push(message.text());
    });
  };

  // 1. Администратор входит и создаёт отдельного пользователя для passkey-сценария.
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const adminPage = await adminContext.newPage();
  watch(adminPage);
  await adminPage.goto("/login");
  await expect(adminPage.getByRole("heading", { name: "С возвращением" })).toBeVisible();
  await adminPage.locator("#username").fill(ADMIN.username);
  await adminPage.locator("#password").fill(ADMIN.login);
  await adminPage.getByRole("button", { name: "Войти", exact: true }).click();
  await adminPage.waitForURL("**/dashboard");
  await expect(adminPage.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();

  await adminPage.goto("/admin/users");
  await expect(adminPage.getByRole("heading", { name: "Пользователи", exact: true })).toBeVisible();
  await adminPage.getByRole("button", { name: "Создать пользователя" }).click();
  await adminPage.locator("#new-username").fill(USER.username);
  await adminPage.locator("#new-admin-password").fill(ADMIN.login);
  await adminPage.getByRole("button", { name: "Создать и получить ссылку" }).click();
  const inviteEl = adminPage.getByTestId("invite-url");
  await expect(inviteEl).toBeVisible();
  const inviteUrl = (await inviteEl.textContent())?.trim() ?? "";
  expect(inviteUrl).toContain("/invite/");
  await adminPage.getByRole("button", { name: "Готово" }).click();
  await adminContext.close();

  // 2. Пользователь активирует аккаунт. WebAuthn требует localhost/HTTPS, поэтому E2E работает на http://localhost:3100.
  const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const userPage = await userContext.newPage();
  watch(userPage);
  await userPage.goto(inviteUrl);
  await expect(userPage.getByRole("heading", { name: /Добро пожаловать, e2e\.passkey/ })).toBeVisible();
  await userPage.locator("#login-password").fill(USER.login);
  await userPage.locator("#login-password-confirm").fill(USER.login);
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.locator("#master-password-confirm").fill(USER.master);
  await userPage.getByRole("button", { name: "Создать зашифрованное хранилище" }).click();
  await expect(userPage.getByRole("heading", { name: "Ваш ключ восстановления" })).toBeVisible({ timeout: 45_000 });
  await userPage.getByRole("dialog").getByRole("checkbox").click();
  await userPage.getByRole("button", { name: "Продолжить" }).click();
  await userPage.waitForURL("**/login?activated=1");

  // 3. Парольный вход и разблокировка хранилища.
  await userPage.locator("#username").fill(USER.username);
  await userPage.locator("#password").fill(USER.login);
  await userPage.getByRole("button", { name: "Войти", exact: true }).click();
  await userPage.waitForURL("**/dashboard");
  await expect(userPage.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: /Здравствуйте, e2e\.passkey/ })).toBeVisible({ timeout: 25_000 });

  // 4. Виртуальный аутентификатор Chromium (CDP WebAuthn): ctap2, internal, resident key + UV.
  const cdp = (await userContext.newCDPSession(userPage)) as unknown as CdpClient;
  await cdp.send("WebAuthn.enable", { enableUI: false });
  const added = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const authenticatorId = added.authenticatorId as string;
  expect(authenticatorId).toBeTruthy();

  // 5. Регистрация passkey на странице «Безопасность».
  await userPage.getByRole("link", { name: "Безопасность", exact: true }).first().click();
  await expect(userPage).toHaveURL(/\/security$/);
  await expect(userPage.getByText("Passkeys (WebAuthn)").first()).toBeVisible();
  await userPage.getByLabel("Название нового passkey").fill("E2E виртуальный ключ");
  await userPage.getByRole("button", { name: "Добавить passkey" }).click();
  await expect(userPage.getByText("Passkey добавлен").first()).toBeVisible({ timeout: 25_000 });
  await expect(userPage.getByText("E2E виртуальный ключ").first()).toBeVisible();
  const credentials = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials as Array<Record<string, unknown>>;
  expect(credentials.length).toBeGreaterThanOrEqual(1);
  expect(credentials[0]?.isResidentCredential).toBe(true);

  // 6. Выход из аккаунта. Хранилище снова заблокировано.
  await userPage.getByRole("button", { name: "Заблокировать хранилище" }).click();
  await expect(userPage.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await userPage.getByRole("button", { name: "Выйти из аккаунта" }).click();
  await userPage.waitForURL("**/login");
  await expect(userPage.getByRole("heading", { name: "С возвращением" })).toBeVisible();

  // 7. Вход без пароля: кнопка passkey → виртуальный аутентификатор → сессия → разблокировка мастер-паролем.
  await userPage.getByRole("button", { name: /Войти с помощью passkey/ }).click();
  await userPage.waitForURL("**/dashboard", { timeout: 25_000 });
  await expect(userPage.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: /Здравствуйте, e2e\.passkey/ })).toBeVisible({ timeout: 25_000 });

  await userContext.close();

  expect(cspErrors, "CSP violations").toEqual([]);
  expect(pageErrors, "Uncaught page errors").toEqual([]);
});
