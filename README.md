# Aegis Vault

Личный закрытый менеджер паролей с оконечным шифрованием (E2EE). Сервер, база данных и администратор не видят мастер-пароль и расшифрованное содержимое хранилища. Регистрация публичная отсутствует: администратор создаёт пользователя и одноразовую ссылку активации.

## Возможности

- **Аккаунт и вход**: отдельные пароль входа и мастер-пароль хранилища; Argon2id для входа; TOTP-2FA (QR-код и одноразовые резервные коды); passkeys (WebAuthn); управление сессиями.
- **Хранилище**: 16 специализированных типов записей (вход, пароль, API-ключ, сервер, SSH-ключ, база данных, почта, Wi-Fi, защищённая заметка, TOTP, коды восстановления, карта, документ, лицензия, криптокошелёк, облако) с динамическими полями и условными секциями; для TOTP-записей код и таймер создаются в браузере без отправки секрета на сервер; общие поля, категории с вложенностью, теги, избранное, корзина с восстановлением/очисткой, история версий записи (до 20 ревизий). Старые записи открываются через адаптер формата v1 → v2.
- **Заметки и блокноты**: автосохранение, предпросмотр с подсветкой кода (Prism, безопасное экранирование), шифрование на клиенте.
- **Генератор**: случайные пароли и фразы из словаря, оценка энтойпии, очистка буфера обмена.
- **Поиск** по расшифрованным данным в браузере (в том числе `Ctrl+K`), фильтры, сортировка.
- **Безопасность**: смена мастер-пароля, ротация ключа восстановления, смена пароля входа, журнал событий.
- **Администрирование**: дашборд, пользователи и одноразовые ссылки активации/сброса, сессии, журнал аудита и событий безопасности, политика безопасности, состояние системы, обновления. Админ-панель проверяет новые релизы на GitHub, показывает версию и список изменений, а также умеет установить обновление (через системный помощник или команду `sudo bash install.sh --update`). Администратор не может читать содержимое чужих хранилищ.
- **Развёртывание**: Docker (multi-stage, non-root), PostgreSQL 17, Redis 7, Caddy с автоматическим HTTPS, резервное копирование с шифрованием и проверкой.

## Стек

Next.js 16 (App Router, standalone), React 19, TypeScript 7 (strict), Tailwind CSS 4, Radix UI, Lucide, React Hook Form + Zod, Better Auth 1.7 (username, admin, twoFactor, passkey), Drizzle ORM + postgres-js, `@node-rs/argon2`, `libsodium-wrappers-sumo` (Argon2id, XChaCha20-Poly1305, HKDF через WebCrypto), ioredis, PrismJS, qrcode.react, Vitest, Playwright.

## Быстрый старт (разработка)

Требования: Node.js 22+, npm, Docker Desktop / Docker Engine с Compose. На Windows порты 5432 и 6379 могут быть заняты, поэтому dev-стек использует `127.0.0.1:55432` (PostgreSQL) и `127.0.0.1:56379` (Redis).

```bash
# 1. Инфраструктура разработки (PostgreSQL + Redis + тестовая БД vault_test)
docker compose -f docker-compose.dev.yml up -d

# 2. Зависимости
npm ci

# 3. Файл окружения
cp .env.example .env.local
# отредактируйте ADMIN_DATABASE_URL/DATABASE_URL/REDIS_URL под dev-порты,
# задайте APP_URL=http://127.0.0.1:3000, BETTER_AUTH_SECRET (>=32 символов),
# POSTGRES_APP_USER/POSTGRES_APP_PASSWORD и остальные значения

# 4. Миграции (заодно создают ограниченную роль vault_app и выдают ей права)
npm run db:migrate

# 5. Первый администратор: печатает одноразовую ссылку активации
npm run bootstrap:admin

# 6. Запуск
npm run dev   # http://127.0.0.1:3000
```

Откройте ссылку активации, задайте пароль входа (>=12 символов), мастер-пароль (>=12 символов) и сохраните показанный ключ восстановления. Ключ восстановления показывается один раз.

Тестовое окружение использует `.env.test` (БД `vault_test`, Redis DB 1). Для E2E Playwright сам поднимает dev-сервер на `http://127.0.0.1:3100` и сбрасывает тестовую БД.

```bash
npm run typecheck
npm test            # unit + integration + security (Vitest)
npm run test:e2e    # Playwright, Chromium: хранилище, все типы записей, passkey, доверенные устройства и recovery
npm run test:e2e:cross-browser  # доверенные устройства в Firefox и WebKit
```

## Быстрый старт (production, Docker)

Скачайте проект с GitHub и установите одной командой на Linux-сервере:

```bash
git clone --branch release --depth 1 https://github.com/bgkv44/aegis-vault.git && cd aegis-vault && sudo bash install.sh
```

Если папка проекта уже на сервере, выполните в ней:

```bash
sudo bash install.sh
```

Установщик спросит домен и email для Let's Encrypt (Enter — `admin@<домен>`), сам сгенерирует все пароли и ключи, при необходимости установит Docker, поднимет стек, дождётся HTTPS и напечатает одноразовую ссылку администратора. Если на сервере есть systemd, установщик настроит помощник для установки обновлений из админ-панели. Неинтерактивно: `sudo bash install.sh --domain vault.example.com --email admin@example.com`. Повторный запуск сохраняет существующие `.env` и ключ и пересобирает приложение. Если сертификат не выпустился (DNS или порты 80/443), установка продолжится: администратор будет создан, а в конце появится команда `sudo bash install.sh --retry-cert` для повторного получения сертификата и завершения установки. Обновление до последнего релиза с GitHub: `sudo bash install.sh --update`. Флаги: `--help`, `--configure-only`, `--dry-run`, `--skip-dns-check`, `--retry-cert`, `--update`.

Нужен Linux-сервер с Docker. Рекомендуется 2 vCPU и 2–4 ГБ RAM. Сервер 1 vCPU / 1 ГБ RAM / 50 ГБ диска тоже подойдёт: установщик скачивает готовый образ приложения из релиза, поэтому сборка на сервере не нужна. Если готового образа нет, приложение собирается на сервере: тогда установщик сам добавит swap 2–4 ГБ, сборка будет долгой (10–30 минут), а памяти после запуска будет впритык.

Ветки репозитория (`dev` и `release`), CI-тесты и публикация релизов описаны в [RELEASING.md](RELEASING.md).

Вручную (если не используете установщик):

```bash
cp .env.example .env
# задайте DOMAIN, ACME_EMAIL, APP_URL, BETTER_AUTH_URL, BETTER_AUTH_SECRET,
# пароли PostgreSQL/Redis; сгенерируйте: openssl rand -base64 48

mkdir -p secrets
openssl rand -base64 48 > secrets/backup_key && chmod 640 secrets/backup_key && chgrp 1001 secrets/backup_key

docker compose up -d --build
docker compose exec app node /app/scripts/bootstrap-admin-prod.mjs admin
```

Caddy публикует только порты 80/443 и завершает TLS. PostgreSQL и Redis не опубликованы на хост и доступны только во внутренней сети Docker. Контейнер приложения работает от непривилегированного пользователя `nextjs` (UID 1001), при старте применяет миграции привилегированной ролью и переводит обычную работу на ограниченную роль PostgreSQL `vault_app` без прав суперпользователя. Подробности — в [DEPLOYMENT.md](DEPLOYMENT.md).

## Структура проекта

```
app/                 маршруты Next.js (страницы и API route handlers)
components/          UI (layout, vault, admin, ui-примитивы)
lib/
  crypto/            клиентская криптография (Argon2id, XChaCha20-Poly1305, HKDF, генератор)
  db/                Drizzle-схема и подключение к PostgreSQL
  services/          серверные сервисы с проверкой владельца и транзакциями
  api.ts             аутентификация, CSRF, rate limit, строгий парсинг, ошибки
  auth.ts, auth-password.ts, validation.ts, rate-limit.ts, ...
proxy.ts             CSP с per-request nonce
drizzle/             SQL-миграции
scripts/             миграции, bootstrap администратора, backup/restore/verify, entrypoint
tests/               unit, integration, security, e2e
Dockerfile, docker-compose.yml, Caddyfile
```

## Документация

- [ARCHITECTURE.md](ARCHITECTURE.md) — архитектура, компоненты, потоки данных.
- [SECURITY.md](SECURITY.md) — модель безопасности и реализованные меры.
- [THREAT_MODEL.md](THREAT_MODEL.md) — активы, нарушители, угрозы и остаточные риски.
- [CRYPTOGRAPHY.md](CRYPTOGRAPHY.md) — примитивы, параметры, формат ключей и AAD.
- [DATABASE.md](DATABASE.md) — схема БД, таблицы, ограничения, индексы.
- [DEPLOYMENT.md](DEPLOYMENT.md) — производственное развёртывание и обновление.
- [BACKUP_RESTORE.md](BACKUP_RESTORE.md) — шифрованные резервные копии, проверка, восстановление.
- [API.md](API.md) — HTTP API.
- [AUDIT_REPORT.md](AUDIT_REPORT.md) — отчёт по безопасности и результатам тестирования.

## Важные ограничения

- Мастер-пароль и ключ восстановления не хранятся на сервере. При утрате обоих восстановление невозможно.
- Ключ хранилища находится только в памяти вкладки. Перезагрузка страницы блокирует хранилище; бездействие дольше политики автоблокировки также блокирует его.
- Регистрация, восстановление пароля по email и административный backdoor отсутствуют. Сброс пароля входа по ссылке администратора не даёт доступа к расшифрованному хранилищу: нужен мастер-пароль или ключ восстановления.
- Redis не резервируется в составе резервной копии: там только счётчики rate limit и временные состояния; сессии и данные хранятся в PostgreSQL.
- Подробные остаточные риски перечислены в [THREAT_MODEL.md](THREAT_MODEL.md) и [AUDIT_REPORT.md](AUDIT_REPORT.md).
