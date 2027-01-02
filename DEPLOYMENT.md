# Развёртывание Aegis Vault (production)

## Требования

- Linux-сервер. Рекомендуется 2 vCPU, 2–4 ГБ RAM и диск с местом под БД и резервные копии. Сервер 1 vCPU / 1 ГБ RAM / 50 ГБ диска тоже подойдёт: установщик скачивает готовый образ приложения из релиза, и сборка на сервере не нужна. Если готового образа нет, приложение собирается на сервере: установщик сам добавит swap-файл 2–4 ГБ, сборка идёт долго (10–30 минут), а после запуска памяти будет впритык — при нагрузке приложение может тормозить.
- Docker Engine 24+ и Docker Compose v2 (`docker compose`).
- Домен, A/AAAA-запись которого указывает на сервер; открытые входящие порты 80/tcp и 443/tcp (и 443/udp для HTTP/3, опционально).
- На хосте для резервного копирования: `gnupg` (gpg) 2.4+, `sha256sum`, `bash`.
- Исходящий доступ к Let's Encrypt (ACME) для Caddy, либо собственные сертификаты (в базовой поставке — автоматический ACME).

## 0. Быстрая установка установщиком

Скачайте проект с GitHub и установите одной командой:

```bash
git clone --branch release --depth 1 https://github.com/bgkv44/aegis-vault.git && cd aegis-vault && sudo bash install.sh
```

Если файлы проекта уже на сервере в отдельной папке (без `node_modules`, `.next`, `.env`, `secrets`, `backups`), выполните в ней:

```bash
sudo bash install.sh
```

Установщик:

1. Проверит проект и запросит домен (`vault.example.com`). Email для Let's Encrypt можно оставить пустым — тогда используется `admin@<домен>`.
2. Сгенерирует все секреты: пароли PostgreSQL и Redis, `BETTER_AUTH_SECRET`, `PROXY_SHARED_SECRET` и ключ `secrets/backup_key` (режимы 600/640).
3. При отсутствии Docker установит Docker Engine и Compose plugin (если не указан `--skip-docker-install`).
4. Проверит, что домен резолвится, а порты 80/443 свободны.
5. Скачает готовый образ приложения из релиза (`AegisVault-<версия>-image.tar.gz`), проверит SHA256 и загрузит его в Docker. Если готового образа нет, включит swap-файл `/swapfile` (2–4 ГБ) при RAM и swap меньше 4 ГБ и соберёт образ на сервере (webpack, память 2 ГБ); отключить swap: `AEGIS_SKIP_SWAP=1`. Выбранный образ записывается в `.env` (`AEGIS_APP_IMAGE`).
6. Запустит `docker compose`, дождётся healthy и ответа HTTPS `/api/health`.
7. Создаст первого администратора и напечатает одноразовую ссылку `/invite/<token>`.

Неинтерактивный запуск и флаги:

```bash
sudo bash install.sh --domain vault.example.com --email admin@example.com
sudo bash install.sh --configure-only   # только .env и ключ, без Docker
sudo bash install.sh --dry-run          # проверка ввода без записи файлов
sudo bash install.sh --retry-cert       # повторить получение HTTPS-сертификата и завершить установку
sudo bash install.sh --update           # скачать и установить последний релиз с GitHub
bash install.sh --help
```

Повторный запуск безопасен: существующий production `.env` и ключ backup не перезаписываются, приложение пересобирается и перезапускается. Локальный `.env` (с `localhost`) автоматически сохраняется как `.env.local-backup-*` и заменяется новым. Если DNS ещё не настроен, используйте `--skip-dns-check` (Caddy не сможет выпустить сертификат до появления A/AAAA-записи).

Если выпустить сертификат не удалось (DNS не указывает на сервер, закрыты порты 80/443 или лимит Let's Encrypt), установщик не останавливается: он создаёт администратора и печатает команду `sudo bash install.sh --retry-cert`. После исправления DNS/портов выполните эту команду — она перезапустит Caddy, снова запросит сертификат, дождётся HTTPS, при необходимости создаст администратора и покажет итог. Если сертификат снова не получен, команда повторит подсказку и завершится с ошибкой; логи: `docker compose logs caddy`.

## 1. Подготовка файла окружения

```bash
cp .env.example .env
chmod 600 .env
```

Заполните `.env`:

| Переменная | Описание | Пример / правило |
|---|---|---|
| `NODE_ENV` | Режим | `production` |
| `APP_URL` | Публичный origin (cookie, ссылки приглашений, WebAuthn) | `https://vault.example.com` |
| `BETTER_AUTH_URL` | Базовый URL Better Auth | `https://vault.example.com` |
| `DOMAIN` | Домен для Caddy | `vault.example.com` |
| `ACME_EMAIL` | Email для Let's Encrypt | `admin@example.com` |
| `BETTER_AUTH_SECRET` | Секрет Better Auth, ≥32 символов | `openssl rand -base64 48` |
| `SESSION_MAX_AGE_HOURS` | Срок сессии, часы (1..168) | `12` |
| `SESSION_UPDATE_AGE_MINUTES` | Интервал продления сессии, минуты | `60` |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Привилегированная роль PostgreSQL: владелец схемы, миграции и восстановление БД | логин/БД `vault`, пароль из `openssl rand -hex 24` |
| `POSTGRES_APP_USER`, `POSTGRES_APP_PASSWORD` | Роль PostgreSQL для обычной работы приложения (создаётся автоматически при старте) | `vault_app`, отдельный пароль из `openssl rand -hex 24` |
| `ADMIN_DATABASE_URL` | Строка подключения привилегированной роли для миграций и восстановления БД | `postgres://vault:<POSTGRES_PASSWORD>@postgres:5432/vault` |
| `DATABASE_URL` | Строка подключения приложения к PostgreSQL от ограниченной роли | `postgres://vault_app:<POSTGRES_APP_PASSWORD>@postgres:5432/vault` |
| `REDIS_PASSWORD`, `REDIS_URL` | Доступ к Redis | `redis://:<REDIS_PASSWORD>@redis:6379/0`, пароль из `openssl rand -hex 24` |
| `TRUSTED_PROXY_IPS` | Доверенные IP/подсети прокси для X-Forwarded-For | `172.28.0.2` (фиксированный адрес Caddy в сети `edge` из `docker-compose.yml`) |
| `PROXY_SHARED_SECRET` | Общий секрет: Caddy добавляет его к запросам, приложение доверяет X-Forwarded-For только с ним | `openssl rand -hex 32` |
| `ADMIN_USERNAME` | Имя администратора по умолчанию для bootstrap | `admin` |
| `BACKUP_ENCRYPTION_KEY_FILE` | Путь к файлу ключа шифрования резервных копий на хосте | `./secrets/backup_key` |
| `BACKUP_KEEP_DAYS` | Срок хранения резервных копий, дней | `14` |

Пароли PostgreSQL и Redis включайте в URL только в URL-безопасном виде (например, hex или base64url без `@ : / ? #`), иначе экранируйте их.

Сгенерируйте ключ резервного копирования **вне** каталога `backups/` и не коммитьте его:

```bash
mkdir -p secrets
openssl rand -base64 48 > secrets/backup_key
chmod 600 secrets/backup_key
```

Этот же файл используется как `--passphrase-file` для GPG и как источник ключа AES-256-GCM для копий из админ-панели (через HKDF-SHA-256); храните резервную копию ключа в защищённом месте (менеджер секретов, офлайн-носитель) отдельно от бэкапов. Без ключа резервные копии не расшифровать.

Каталог `secrets/` монтируется в контейнер `app` только для чтения (`./secrets:/app/secrets:ro`). Контейнер работает от UID/GID `1001` (`nextjs`), поэтому файл ключа должен быть ему читаем: например, оставьте владельца — пользователя деплоя, задайте группу `1001` и режим `640`: `chgrp 1001 secrets/backup_key && chmod 640 secrets/backup_key`.

> `.env` и `secrets/` исключены из `.gitignore` и `.dockerignore` и не попадают в Docker-образ.

## 2. Запуск стека

```bash
docker compose up -d --build
```

Что происходит:

1. Собирается multi-stage образ: `npm ci` → `next build` → runtime-образ на `node:22-bookworm-slim` с standalone-сервером, статикой, миграциями и служебными скриптами.
2. Запускаются `postgres` и `redis` во внутренней сети `internal` (порты не публикуются). Ожидается их healthcheck.
3. Контейнер `app` (UID 1001, `cap_drop: ALL`, `no-new-privileges`) через entrypoint подключается привилегированной ролью (`ADMIN_DATABASE_URL`), применяет миграции (`drizzle/*.sql`, advisory lock), создаёт/ужесточает ограниченную роль `vault_app` (только `SELECT/INSERT/UPDATE/DELETE` на таблицы и `USAGE/SELECT` на последовательности; без `SUPERUSER`, `CREATEDB`, `CREATEROLE`, DDL, `TRUNCATE` и `session_replication_role`) и запускает `node server.js` уже от `DATABASE_URL` с ролью `vault_app`.
4. После healthcheck приложения (`GET /api/health`, PostgreSQL + Redis) запускается Caddy, публикующий только 80/443 и получающий TLS-сертификат для `DOMAIN`.

Проверка:

```bash
docker compose ps
docker compose logs app --tail=50
docker compose logs caddy --tail=50
curl -fsS https://vault.example.com/api/health
```

Ожидаемый ответ `/api/health`: `{"status":"ok","checks":{"database":true,"redis":true},...}`.

Проверьте, что PostgreSQL/Redis не опубликованы на хост:

```bash
docker compose port postgres 5432   # пусто / ошибка: порт не опубликован
docker compose port redis 6379      # пусто
docker compose port caddy 443       # 0.0.0.0:443
```

## 3. Первый администратор

```bash
docker compose exec app node /app/scripts/bootstrap-admin-prod.mjs admin
```

Скрипт создаёт администратора в статусе `pending` и печатает одноразовую ссылку `https://vault.example.com/invite/<token>` (TTL 48 часов). Он идемпотентен: при наличии администратора сообщает об этом и не создаёт нового. При повторном запуске в Git Bash на Windows может потребоваться `MSYS_NO_PATHCONV=1` перед командой.

Откройте ссылку в браузере, задайте:

- пароль входа (от 12 символов) — для входа в аккаунт;
- мастер-пароль (от 12 символов) — для шифрования хранилища; он не покидает браузер;
- сохраните показанный ключ восстановления (14 групп по 4 символа) в надёжном месте — он показывается один раз.

После активации войдите и создайте обычных пользователей через «Администрирование → Пользователи». Каждому выдаётся одноразовая ссылка активации (повторный выпуск через подтверждение паролем администратора инвалидирует прежние неиспользованные ссылки).

## 4. Эксплуатация

- Логи: `docker compose logs -f app caddy postgres redis` (ротация json-file: 10 МБ × 5 на сервис).
- Перезапуск: `docker compose restart app`.
- Остановка: `docker compose down` (данные сохраняются в named volumes `pgdata`, `redisdata`, `caddy_data`, `caddy_config`).
- Обновление конфигурации Caddy: изменить `Caddyfile` и выполнить `docker compose restart caddy`.
- Изменение секретов Better Auth: после смены `BETTER_AUTH_SECRET` существующие сессии станут недействительны; потребуется повторный вход. Смена паролей PostgreSQL/Redis требует согласованного обновления `.env` и пересоздания томов/пользователей БД (планируйте заранее или переносите данные). При смене `POSTGRES_APP_PASSWORD` перезапустите `app`: entrypoint обновит пароль роли `vault_app` и права; при смене `POSTGRES_PASSWORD` обновите также `ADMIN_DATABASE_URL` и `DATABASE_URL`.
- Восстановление базы данных из админ-панели (`/api/admin/backup/*`) выполняет `TRUNCATE` и `session_replication_role = replica` через отдельное подключение `ADMIN_DATABASE_URL`; обычные запросы приложения идут только от ограниченной роли `vault_app` и не могут менять схему или отключать триггеры.
- Ключ шифрования бэкапов нельзя менять без перешифровки старых копий: старые копии остаются зашифрованы старым ключом.
- Политика безопасности (автоблокировка, лимиты входа) настраивается в админ-панели: «Настройки».
- Восстановление доступа пользователя: администратор выдаёт ссылку сброса пароля входа (TTL 24 часа). Она меняет только пароль входа; для расшифровки хранилища пользователю всё равно нужен мастер-пароль или ключ восстановления. Мастер-пароль администратор не сбрасывает.

## 5. Обновление приложения

Релизы публикуются в https://github.com/bgkv44/aegis-vault/releases (тег `vX.Y.Z`, архив `AegisVault-X.Y.Z.zip`, `SHA256SUMS.txt`).

### Из админ-панели

Раздел «Обновления» проверяет GitHub API и показывает установленную версию, доступные версии и список изменений. При доступном обновлении появляется уведомление на главной странице админки и точка в пункте меню «Обновления».

- Если при установке на сервере был настроен systemd-помощник (`sudo bash install.sh` на сервере с systemd), в панели есть кнопка «Установить». Панель не получает доступ к Docker-сокету: она пишет запрос в `updates/request.json`, а systemd path-юнит `aegis-vault-update.path` запускает `install.sh --apply-update` от root. Скрипт скачивает архив и `SHA256SUMS.txt`, проверяет SHA256, заменяет файлы (сохраняя `.env`, `secrets`, `backups`, `updates`), пересобирает и перезапускает контейнеры, ждёт healthcheck и HTTPS. При ошибке до запуска или unhealthy-контейнере заменённые файлы восстанавливаются из резервной копии.
- Если systemd-помощника нет, панель показывает ручную команду `sudo bash install.sh --update`.

### Вручную на сервере

```bash
# Скачать последний релиз с GitHub, проверить SHA256 и обновить
export AEGIS_UPDATE_REPO=bgkv44/aegis-vault   # необязательно, это значение по умолчанию
sudo bash install.sh --update
```

Для приватного репозитория или большего лимита GitHub API можно задать `GITHUB_TOKEN` в окружении установщика и приложения.

Каталог `updates/` монтируется в контейнер приложения (`/app/updates`) и должен быть доступен для записи пользователю контейнера (UID/GID 1001): установщик создаёт его с правами `770` и группой `1001`. Не удаляйте `updates/helper.json` и `updates/status.json` вручную.

### Классический ручной способ

```bash
# 1. Резервная копия перед обновлением
bash scripts/backup.sh
bash scripts/verify-backup.sh latest

# 2. Обновление кода
git pull --ff-only   # или распакуйте новый релиз

# 3. Пересборка и запуск (миграции применятся автоматически при старте)
docker compose build --pull
docker compose up -d

# 4. Проверка
docker compose ps
docker compose logs app --tail=50
curl -fsS https://vault.example.com/api/health
```

Если новая версия содержит несовместимую миграцию или ошибку, выполните откат кода и при необходимости восстановите БД из резервной копии, снятой до обновления ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)). Автоматического отката миграций нет. При обновлении через `install.sh --update` откатываются только файлы приложения при ошибке запуска; базу данных перед крупными обновлениями всё равно стоит сохранять через `scripts/backup.sh`.

## 6. Рекомендации по защите хоста

- Закройте все входящие порты, кроме 80/443 (и SSH с ограничением по ключам/адресам).
- Не публикуйте 5432 и 6379; не добавляйте `ports` для postgres/redis без острой необходимости.
- Ограничьте права на `.env`, `secrets/backup_key`, каталог `backups/` (`chmod 640`/`700`: ключ читает пользователь деплоя и группа `1001` контейнера `app`).
- Не публикуйте порт приложения (3000) на хост: наружу открывайте только Caddy (80/443). Приложение принимает X-Forwarded-For только с секретом `PROXY_SHARED_SECRET`, который добавляет Caddy.
- Включите автоматические обновления безопасности ОС и Docker-образов (`docker compose build --pull` по регламенту).
- Настройте регулярный запуск `scripts/backup.sh` (cron/systemd timer), проверку `verify-backup.sh` и копирование зашифрованных файлов в отдельное хранилище.
- Не устанавливайте сторонние скрипты в UI и не ослабляйте CSP в `proxy.ts`.
- Для мониторинга используйте `/api/health` и Docker healthcheck; журналы Caddy/приложения можно дублировать во внешний сбор логов.

## 7. Разработка (отличия)

- `docker-compose.dev.yml` публикует PostgreSQL на `127.0.0.1:55432` и Redis на `127.0.0.1:56379` (на Windows стандартные порты могут быть зарезервированы), создаёт тестовую БД `vault_test` через `scripts/init-test-db.sh`.
- Приложение запускается на хосте: `npm run dev` (`http://127.0.0.1:3000`), окружение — `.env.local`; тесты — `.env.test`.
- В dev-режиме CSP допускает `'unsafe-eval'` и `ws:`/`wss:` для HMR; в production эти исключения отсутствуют.
