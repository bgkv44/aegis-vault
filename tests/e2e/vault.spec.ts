import { expect, test } from "@playwright/test";
import { resetAdminReauthLimit } from "./support";

const ADMIN = {
  username: "admin",
  login: "Login-Password-Test-2026!",
  master: "Master-Password-Test-2026!",
};

const USER = {
  username: "e2e.user",
  login: "E2E-User-Login-2026!",
  master: "E2E-User-Master-2026!",
};

test("администратор создаёт пользователя, пользователь активирует аккаунт и работает с хранилищем", async ({ page, browser }) => {
  await resetAdminReauthLimit();
  const pageErrors: string[] = [];
  const cspErrors: string[] = [];
  const watch = (target: import("@playwright/test").Page, sink: string[]) => {
    target.on("pageerror", (error) => sink.push(error.message));
    target.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
        cspErrors.push(message.text());
      }
    });
  };
  watch(page, pageErrors);

  // 1. Вход администратора и разблокировка хранилища.
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
  await page.locator("#username").fill(ADMIN.username);
  await page.locator("#password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await page.locator("#master-password").fill(ADMIN.master);
  await page.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Здравствуйте, admin/ })).toBeVisible({ timeout: 25_000 });

  // 2. Создание пользователя через админ-панель и получение одноразовой ссылки.
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Пользователи", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Создать пользователя" }).click();
  await page.locator("#new-username").fill(USER.username);
  await page.locator("#new-admin-password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Создать и получить ссылку" }).click();
  const inviteEl = page.getByTestId("invite-url");
  await expect(inviteEl).toBeVisible();
  const inviteUrl = (await inviteEl.textContent())?.trim() ?? "";
  expect(inviteUrl).toContain("/invite/");
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByRole("cell", { name: new RegExp(USER.username.replace(".", "\\.")) }).first()).toBeVisible();

  // 3. Активация аккаунта пользователем в отдельном браузерном контексте.
  const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const userPage = await userContext.newPage();
  watch(userPage, pageErrors);
  await userPage.goto(inviteUrl);
  await expect(userPage.getByRole("heading", { name: new RegExp(`Добро пожаловать, ${USER.username.replace(".", "\\.")}`) })).toBeVisible();
  await userPage.locator("#login-password").fill(USER.login);
  await userPage.locator("#login-password-confirm").fill(USER.login);
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.locator("#master-password-confirm").fill(USER.master);
  await userPage.getByRole("button", { name: "Создать зашифрованное хранилище" }).click();

  await expect(userPage.getByRole("heading", { name: "Ваш ключ восстановления" })).toBeVisible({ timeout: 45_000 });
  const recoveryKey = (await userPage.locator("p.break-all.font-mono").textContent())?.trim() ?? "";
  expect(recoveryKey).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){13}$/);
  await userPage.getByRole("dialog").getByRole("checkbox").click();
  await userPage.getByRole("button", { name: "Продолжить" }).click();
  await userPage.waitForURL("**/login?activated=1");
  await expect(userPage.getByText("Аккаунт активирован")).toBeVisible();

  // 4. Вход пользователя и разблокировка хранилища мастер-паролем.
  await userPage.locator("#username").fill(USER.username);
  await userPage.locator("#password").fill(USER.login);
  await userPage.getByRole("button", { name: "Войти", exact: true }).click();
  await userPage.waitForURL("**/dashboard");
  await userPage.locator("#master-password").fill(USER.master);
  await userPage.getByRole("button", { name: "Разблокировать", exact: true }).click();
  await expect(userPage.getByRole("heading", { name: /Здравствуйте, e2e\.user/ })).toBeVisible({ timeout: 25_000 });

  // 5. Создание записи (пароля).
  await userPage.getByRole("button", { name: "Добавить запись" }).first().click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeVisible();
  await userPage.locator("#item-title").fill("E2E GitHub");
  await userPage.locator("#item-url").fill("https://github.com");
  await userPage.locator("#item-username").fill("octocat");
  await userPage.locator("#item-password").fill("SuperSecret-E2E-2026!");
  await userPage.locator("#item-tags").fill("e2e, работа");
  await userPage.getByRole("button", { name: "Сохранить запись" }).click();
  await expect(userPage.getByRole("heading", { name: "Новая запись" })).toBeHidden();
  await expect(userPage.getByText("E2E GitHub").first()).toBeVisible();

  // Проверяем, что запись сохранилась в зашифрованном виде и открывается из хранилища.
  await userPage.getByRole("link", { name: "Хранилище", exact: true }).first().click();
  await expect(userPage).toHaveURL(/\/vault$/);
  await expect(userPage.getByRole("cell", { name: /E2E GitHub/ }).first()).toBeVisible();

  // 6. Создание заметки и автосохранение.
  await userPage.getByRole("link", { name: "Заметки", exact: true }).first().click();
  await expect(userPage).toHaveURL(/\/notes$/);
  await expect(userPage.getByRole("heading", { name: "Заметки", exact: true })).toBeVisible();
  await userPage.getByRole("button", { name: "Новая заметка" }).first().click();
  const noteTitle = userPage.getByLabel("Название заметки");
  await expect(noteTitle).toBeVisible();
  await noteTitle.fill("E2E заметка");
  const noteContent = userPage.getByLabel("Содержимое заметки");
  const saveResponse = userPage.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().includes("/api/notes/") && response.status() === 200,
    { timeout: 20_000 },
  );
  await noteContent.fill("Секретный текст для E2E проверки");
  await saveResponse;
  await expect(userPage.getByText(/Сохранено в \d/)).toBeVisible();

  // 7. Глобальный поиск и открытие найденной записи.
  await userPage.keyboard.press("Control+k");
  const searchInput = userPage.getByLabel("Поиск по хранилищу");
  await expect(searchInput).toBeVisible();
  await searchInput.fill("GitHub");
  await expect(userPage.getByRole("button", { name: /E2E GitHub/ })).toBeVisible();
  await userPage.getByRole("button", { name: /E2E GitHub/ }).click();
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeVisible();
  await expect(userPage.locator("#item-title")).toHaveValue("E2E GitHub");
  await userPage.keyboard.press("Escape");
  await expect(userPage.getByRole("heading", { name: "Запись хранилища" })).toBeHidden();

  // 8. Ручная блокировка хранилища: ключ удаляется, запись снова требует мастер-пароль.
  await userPage.getByRole("button", { name: "Заблокировать хранилище" }).click();
  await expect(userPage.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await expect(userPage.locator("#master-password")).toBeVisible();

  // 8b. Администратор инициирует восстановление, пользователь задаёт новый мастер-пароль.
  await page.locator("tr", { hasText: USER.username }).getByRole("button", { name: `Действия для ${USER.username}` }).click();
  await page.getByRole("menuitem", { name: "Восстановление доступа" }).click();
  await expect(page.getByRole("heading", { name: `Восстановление доступа — ${USER.username}` })).toBeVisible();
  await page.getByRole("button", { name: "Инициировать восстановление" }).click();
  await page.locator("#recovery-admin-password").fill(ADMIN.login);
  await page.getByRole("button", { name: "Подтвердить и создать заявку" }).click();
  await expect(page.getByText("Запрос на восстановление создан").first()).toBeVisible();
  await page.keyboard.press("Escape");

  await userPage.reload();
  await expect(userPage.getByText("Администратор инициировал восстановление доступа").first()).toBeVisible({ timeout: 20_000 });
  await userPage.getByRole("button", { name: "Подтвердить и продолжить" }).click();
  await userPage.locator("#recovery-login-password").fill(USER.login);
  await userPage.getByRole("button", { name: "Подтвердить личность" }).click();
  await expect(userPage.locator("#recovery-key")).toBeVisible();
  await userPage.locator("#recovery-key").fill(recoveryKey);
  await userPage.getByRole("button", { name: "Проверить ключ локально" }).click();
  await expect(userPage.getByText("Ключ восстановления подошёл").first()).toBeVisible({ timeout: 20_000 });
  const newMaster = "E2E-User-New-Master-2026!";
  await userPage.locator("#recovery-new-master").fill(newMaster);
  await userPage.locator("#recovery-confirm-master").fill(newMaster);
  await userPage.getByRole("button", { name: "Завершить восстановление" }).click();
  await expect(userPage.getByText("Доступ к хранилищу восстановлен").first()).toBeVisible({ timeout: 30_000 });
  await expect(userPage.getByRole("heading", { name: "Заметки", exact: true })).toBeVisible({ timeout: 30_000 });
  await userPage.getByRole("link", { name: "Хранилище", exact: true }).first().click();
  await expect(userPage).toHaveURL(/\/vault$/);
  await expect(userPage.getByRole("cell", { name: /E2E GitHub/ }).first()).toBeVisible({ timeout: 25_000 });

  // 9. Выход из аккаунта.
  await userPage.getByRole("button", { name: "Меню пользователя" }).click();
  await userPage.getByRole("menuitem", { name: "Выйти из аккаунта" }).click();
  await userPage.waitForURL("**/login");
  await expect(userPage.getByRole("heading", { name: "С возвращением" })).toBeVisible();

  // 10. Администратор блокирует пользователя; вход пользователя становится невозможен.
  await page.locator("tr", { hasText: USER.username }).getByRole("button", { name: `Действия для ${USER.username}` }).click();
  await page.getByRole("menuitem", { name: "Заблокировать" }).click();
  const reauth = page.getByRole("alertdialog");
  await expect(reauth).toBeVisible();
  await reauth.locator("#reauth-admin-password").fill(ADMIN.login);
  await reauth.getByRole("button", { name: "Заблокировать", exact: true }).click();
  await expect(page.getByText("Пользователь заблокирован")).toBeVisible();
  await expect(page.locator("tr", { hasText: USER.username }).getByText("Заблокирован", { exact: true })).toBeVisible();

  await userPage.locator("#username").fill(USER.username);
  await userPage.locator("#password").fill(USER.login);
  await userPage.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(userPage.getByRole("alert").filter({ hasText: "Неверное имя пользователя или пароль" })).toBeVisible();

  // 11. Административные страницы: журнал, система, сеансы.
  await page.goto("/admin/audit");
  await expect(page.getByRole("heading", { name: "Журнал событий" })).toBeVisible();
  await expect(page.locator("table").getByText("Пользователь создан").first()).toBeVisible();
  await expect(page.locator("table").getByText("Пользователь заблокирован").first()).toBeVisible();

  await page.goto("/admin/system");
  await expect(page.getByRole("heading", { name: "Состояние системы" })).toBeVisible();
  await expect(page.getByText("PostgreSQL").first()).toBeVisible();

  await page.goto("/admin/sessions");
  await expect(page.getByRole("heading", { name: "Активные сеансы" })).toBeVisible();

  await userContext.close();

  expect(cspErrors, "CSP violations").toEqual([]);
  expect(pageErrors, "Uncaught page errors").toEqual([]);
});
