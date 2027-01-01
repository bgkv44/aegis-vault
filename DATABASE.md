# База данных Aegis Vault

СУБД: PostgreSQL 17 (в Docker-образе `postgres:17-alpine`), доступ только по внутренней сети Docker. ORM: Drizzle ORM (`lib/db/schema.ts`), миграции в `drizzle/` (`0000_init.sql`, `0001_broken_next_avengers.sql`, `0002_futuristic_giant_man.sql` + `drizzle/meta`). Подключение через `postgres-js` (`lib/db/index.ts`), строки SQL — только параметризованные запросы Drizzle.

## Роли PostgreSQL

- `vault_app` (`DATABASE_URL`) — обычная работа приложения: `LOGIN`, без `SUPERUSER`/`CREATEDB`/`CREATEROLE`, только `SELECT/INSERT/UPDATE/DELETE` на таблицы `public` и `USAGE/SELECT` на последовательности. Нет DDL, `TRUNCATE` и права менять `session_replication_role`.
- `vault` (`ADMIN_DATABASE_URL`, `POSTGRES_USER`) — привилегированная роль владельца схемы: миграции (`scripts/migrate.ts`, `scripts/migrate-prod.mjs`, entrypoint) и восстановление БД из админ-панели (`applyDatabaseBackup`). При старте приложения роль `vault_app` создаётся/обновляется и получает права на все текущие и будущие таблицы/последовательности (`lib/db/provision.ts` и `scripts/migrate-prod.mjs`).

## Принцип хранения

В таблицах хранилища нет открытых пользовательских данных. Полезная нагрузка записей, заметок, категорий, тегов, блокнотов и ревизий — только `ciphertext` (base64), `nonce` (base64) и `crypto_version`. Названия категорий/тегов/блокнотов, заголовки и содержимое заметок, логины, пароли, URL и произвольные поля находятся внутри шифротекста. Сервер не имеет ключей расшифровки.

## Группы таблиц

### Аутентификация и доступ (Better Auth + приложение)

| Таблица | Назначение | Ключевые поля и ограничения |
|---|---|---|
| `user` | Учётные записи | `id` (text, PK, непрозрачный ID Better Auth), `name`, `email` unique (синтетический `${username}@vault.local`), `email_verified`, `username` unique, `role` (`admin`/`user`), `banned`, `ban_reason`, `ban_expires`, `two_factor_enabled`, `status` (`pending`/`active`), `last_login_at`, timestamps. Индекс по `username`/`email` (unique). |
| `session` | Сессии | `id` text PK, `expires_at`, `token` unique, `user_id` FK → `user` cascade, `ip_address`, `user_agent`, `impersonated_by`, timestamps. Индекс `session_user_id_idx`. |
| `account` | Провайдеры входа | `id` PK, `account_id`, `provider_id` (credential), `user_id` FK cascade, `password` — Argon2id-хеш пароля входа (только для `credential`), токены OAuth (не используются), timestamps. Индекс `account_user_id_idx`. |
| `two_factor` | TOTP | `id` PK, `secret`, `backup_codes` (хеши), `user_id` FK cascade, `verified`, `failed_verification_count`, `locked_until`. Индексы `two_factor_secret_idx`, `two_factor_user_id_idx`. |
| `passkey` | WebAuthn passkeys | `id` PK, `name`, `public_key`, `user_id` FK cascade, `credential_id` unique, `counter`, `device_type`, `backed_up`, `transports`, `aaguid`, `created_at`. Индексы `passkey_user_id_idx`, `passkey_credential_id_idx`. |
| `verification` | Служебная таблица Better Auth | `id` uuid PK, `identifier`, `value`, `expires_at`, timestamps; индекс `verification_identifier_idx`. |
| `user_role` | Нормализованная запись роли | `user_id` FK cascade, `role`, `created_at`; PK (`user_id`, `role`?). Роль всегда пишется вместе с `user.role` в одной транзакции; `user.role` авторитетна для Better Auth. |
| `invitation` | Одноразовые ссылки активации/сброса | `id` uuid PK default random, `user_id` FK cascade, `token_hash` unique (SHA-256 токена), `purpose` enum `activate`/`reset`, `created_by` FK set null, `expires_at` timestamptz, `used_at`, `created_at`. Индексы `invitation_user_id_idx`, `invitation_expires_at_idx`. |

### Ключи хранилища

| Таблица | Назначение | Поля |
|---|---|---|
| `vault` | Хранилище пользователя | `id` uuid PK, `user_id` unique FK cascade, `key_version` (по умолчанию 1; увеличивается при смене мастер-пароля, в том числе при завершении восстановления), timestamps. |
| `vault_key_envelope` | Конверт vault key мастер-паролем | `id` uuid PK, `vault_id` unique FK cascade, `kdf` (`argon2id13`), `kdf_ops_limit`, `kdf_mem_limit`, `kdf_parallelism`, `salt`, `nonce`, `ciphertext`, `crypto_version`, timestamps. |
| `recovery_key_metadata` | Конверт vault key ключом восстановления | `id` uuid PK, `vault_id` unique FK cascade, `kdf` (`hkdf-sha256`), `salt`, `nonce`, `ciphertext`, `crypto_version`, timestamps. |
| `vault_recovery_request` | Заявка администратора на восстановление доступа | `id` uuid PK default random; `user_id` text FK → `user` cascade; `initiated_by` text FK → `user` set null; `status` enum `recovery_request_status` (`pending`/`confirmed`/`completed`/`cancelled`/`expired`/`failed`, default `pending`); `token_hash` text unique (SHA-256 одноразового токена, не сам токен); `expires_at` timestamptz (TTL 30 минут); `notified_at`, `confirmed_at`, `completed_at`, `cancelled_at`, `created_at`, `updated_at`. Уникальный частичный индекс `vault_recovery_request_one_active_idx` по `user_id` для `status IN ('pending','confirmed')` — не более одной активной заявки пользователя; индексы `vault_recovery_request_user_created_idx` (`user_id`, `created_at`) и `vault_recovery_request_status_expires_idx` (`status`, `expires_at`). |

### Доверенные устройства (Remember this device)

| Таблица | Назначение | Поля и ограничения |
|---|---|---|
| `trusted_device` | Зарегистрированное устройство пользователя | `id` uuid PK; `user_id` FK → `user` cascade; `public_key` text (SPKI ECDSA P-256, base64url); `algorithm` (`ECDSA-P256-SHA256`); `name`, `browser`, `os`, `user_agent` (метаданные без секретов); `status` enum `trusted_device_status` (`active`/`disabled`/`revoked`); `enrolled_at`, `last_verified_at`, `revoked_at`, `created_at`, `updated_at`. Индексы `trusted_device_user_idx`, `trusted_device_status_idx`. |
| `trusted_device_envelope` | Зашифрованный Vault Key для конкретного устройства | `id` uuid PK; `device_id` unique FK → `trusted_device` cascade; `user_id` FK → `user` cascade; `vault_id` FK → `vault` cascade; `ciphertext`, `nonce` (AES-256-GCM, 96-бит), `algorithm` (`AES-256-GCM`), `key_version` (версия ключа на момент создания конверта), timestamps. Индекс `trusted_device_envelope_user_idx`. |
| `trusted_device_challenge` | Одноразовый challenge для auto-unlock | `id` uuid PK; `device_id` FK cascade; `user_id` FK cascade; `session_id` FK → `session` cascade; `purpose` (`auto_unlock`); `origin` (ожидаемый origin); `challenge_hash` unique (SHA-256 challenge, не сам challenge); `expires_at` (TTL 60 секунд); `consumed_at`; `created_at`. Индексы по `device_id`, `user_id`, `expires_at`. |
| `trusted_device_session` | Связь устройства с сессиями, в которых оно прошло проверку | `device_id` FK cascade, `session_id` FK cascade, `user_id` FK cascade, `last_verified_at`; составной PK (`device_id`, `session_id`); индексы `trusted_device_session_session_idx`, `trusted_device_session_user_idx`. Нужна для завершения связанных сессий при отзыве устройства. |

### Зашифрованные данные хранилища

| Таблица | Назначение | Поля и связи |
|---|---|---|
| `category` | Категории (дерево) | `id` uuid PK (генерирует клиент), `user_id` FK cascade, `parent_id` uuid (проверяется сервисом на принадлежность и отсутствие циклов), `ciphertext`, `nonce`, `crypto_version`, timestamps. Индексы `category_user_id_idx`, `category_parent_id_idx`. |
| `tag` | Теги | `id` uuid PK, `user_id` FK cascade, `ciphertext`, `nonce`, `crypto_version`, `created_at`. Индекс `tag_user_id_idx`. |
| `vault_item` | Записи | `id` uuid PK, `user_id` FK cascade, `category_id` FK → `category` set null, `ciphertext`, `nonce`, `crypto_version`, `deleted_at` (мягкое удаление/корзина), timestamps. Индексы `vault_item_user_deleted_idx`, `vault_item_user_category_idx`. |
| `item_revision` | История версий записи | `id` uuid PK default random, `item_id` FK cascade, `user_id` FK cascade, `ciphertext`, `nonce`, `crypto_version`, `created_at`. При обновлении payload предыдущий шифротекст сохраняется в ревизию; хранятся последние 20 (`MAX_REVISIONS`). Индекс `item_revision_item_created_idx`. |
| `vault_item_tag` | Связь записей и тегов | `item_id`, `tag_id`, PK пара, FK cascade; индекс `vault_item_tag_tag_idx`. |
| `notebook` | Блокноты | `id` uuid PK, `user_id` FK cascade, `ciphertext`, `nonce`, `crypto_version`, timestamps. Индекс `notebook_user_id_idx`. |
| `note` | Заметки | `id` uuid PK, `user_id` FK cascade, `notebook_id` FK → `notebook` set null, `ciphertext`, `nonce`, `crypto_version`, `deleted_at`, timestamps. Индексы `note_user_deleted_idx`, `note_notebook_idx`. |
| `note_tag` | Связь заметок и тегов | `note_id`, `tag_id`, PK пара, FK cascade; индекс `note_tag_tag_idx`. |
| `favorite` | Избранное | `id` uuid PK default random, `user_id` FK cascade, `target_type` enum `item`/`note`, `target_id` uuid, `created_at`. Уникальный индекс `favorite_user_target_idx` (`user_id`, `target_type`, `target_id`), индекс `favorite_user_type_idx`. Принадлежность target проверяется сервисом. |

### Аудит, события, политика

| Таблица | Назначение | Поля |
|---|---|---|
| `audit_log` | Журнал действий | `id` uuid PK, `user_id` FK set null, `actor_id` FK set null, `action` (до 80 символов), `entity_type`, `entity_id`, `ip`, `user_agent`, `metadata` jsonb (очищается санитайзером), `created_at`. Индексы `audit_log_user_created_idx`, `audit_log_action_created_idx`, `audit_log_created_idx`. |
| `security_event` | События безопасности | `id` uuid PK, `user_id` FK set null, `type`, `severity` (`info`/`warning`/`critical`), `ip`, `user_agent`, `metadata` jsonb, `created_at`. Индексы `security_event_created_idx`, `security_event_type_created_idx`. |
| `security_policy` | Политика (одна строка id=1) | `vault_auto_lock_minutes` (1..240, по умолчанию 15), `login_max_attempts` (3..20, по умолчанию 5), `login_window_minutes` (1..120, 15), `login_lock_minutes` (1..240, 15), `updated_at`, `updated_by`. |

Всего 28 таблиц (плюс служебные объекты drizzle-миграций: схема `drizzle`, таблица `drizzle.__drizzle_migrations`).

## Целостность и изоляция

- **Изоляция пользователей**: каждая таблица хранилища содержит `user_id` (кроме связующих `vault_item_tag`/`note_tag`, где владение проверяется через родителя). Все SELECT/UPDATE/DELETE в сервисах включают условие `userId` из сессии; чужие идентификаторы возвращают 404.
- **Каскады**: удаление пользователя удаляет его сессии, аккаунты, 2FA, passkeys, приглашения, хранилище, конверты, заявки на восстановление, категории, теги, записи, ревизии, заметки, блокноты, избранное; у заявок, инициированных удалённым администратором, `initiated_by` становится `NULL`; аудит/события сохраняются с `user_id = NULL` (`ON DELETE SET NULL`) для истории.
- **Внешние ключи**: `vault_item.category_id` и `note.notebook_id` используют `ON DELETE SET NULL`, чтобы удаление категории/блокнота не теряло записи; принадлежность проверяется до записи.
- **Транзакции**: активация аккаунта, смена пароля входа/сброс, создание записи с тегами, обновление записи с ревизией и тегами, удаление и восстановление, создание заявки на восстановление и её завершение, регистрация/отзыв доверенного устройства и потребление challenge выполняются в транзакциях Drizzle (`db.transaction`). Завершение восстановления блокирует строку заявки (`FOR UPDATE`), проверяет `expectedKeyVersion`, заменяет только `vault_key_envelope`, увеличивает `vault.key_version`, помечает заявку `completed`, удаляет остальные сессии пользователя и отзывает все доверенные устройства в одной транзакции. Создание challenge блокирует строку устройства (`FOR UPDATE`), поэтому регистрация, выдача challenge и отзыв сериализуются и не оставляют противоречивого состояния. Проверка challenge блокирует строку challenge (`FOR UPDATE`), проверяет TTL и атомарно выставляет `consumed_at`, поэтому повторное использование невозможно.
- **Ограничения целостности**: уникальные индексы на `user.email`, `user.username`, `session.token`, `invitation.token_hash`, `passkey.credential_id`, `vault.user_id`, `vault_key_envelope.vault_id`, `recovery_key_metadata.vault_id`, `vault_recovery_request.token_hash`, `trusted_device_challenge.challenge_hash`, `trusted_device_envelope.device_id`, `favorite(user_id,target_type,target_id)`, первичные ключи связующих таблиц; частичный уникальный индекс `vault_recovery_request_one_active_idx`; NOT NULL на всех обязательных полях; enum-типы `favorite_target`, `invitation_purpose`, `recovery_request_status`, `trusted_device_status`.
- **Роль администратора**: `user.role` и запись `user_role`; админские операции проверяют `role === "admin"` и дополнительное подтверждение паролем входа.
- **Секреты**: в БД отсутствуют мастер-пароль, ключ восстановления, открытые данные хранилища, пароли входа в открытом виде, device unlock key, private signing key и plaintext Vault Key; для заявок восстановления хранится только SHA-256-хеш одноразового токена (`token_hash`), а для challenge — SHA-256 хеш (`challenge_hash`); сырой токен/пароль и challenge не сохраняются. Сервер хранит для устройства только публичный ключ подписи и AES-GCM конверт Vault Key. Проверяется тестом `tests/security/data-protection.test.ts` (сканирование таблиц через `row_to_json`), а также `tests/integration/devices.test.ts`.

## Миграции

- Схема создаётся миграцией `drizzle/0000_init.sql` (сгенерирована Drizzle Kit, enum'ы, индексы, внешние ключи); миграция `drizzle/0001_broken_next_avengers.sql` добавляет enum `recovery_request_status` и таблицу `vault_recovery_request`; миграция `drizzle/0002_futuristic_giant_man.sql` добавляет enum `trusted_device_status` и таблицы `trusted_device`, `trusted_device_envelope`, `trusted_device_challenge`, `trusted_device_session` с индексами и внешними ключами (итого 28 таблиц). Миграция 0002 только добавляет новые объекты и не изменяет существующие форматы и данные.
- В разработке: `npm run db:migrate` (`scripts/migrate.ts`, Drizzle migrator → таблица `drizzle.__drizzle_migrations`).
- В production Docker: `scripts/docker-entrypoint.sh` вызывает `scripts/migrate-prod.mjs` (использует только пакет `postgres` из standalone-бандла, повторяет логику Drizzle migrator: схема `drizzle`, `__drizzle_migrations`, hash SHA-256, применение в транзакции, advisory lock для сериализации реплик; подключается через `ADMIN_DATABASE_URL` и после миграций выдаёт права ограниченной роли `vault_app`).
- Изменение схемы: `npm run db:generate` → новая SQL-миграция → проверка `npm test` (test global setup применяет миграции к `vault_test`) → сборка образа (миграция применится при старте).

## Обслуживание и резервное копирование

- Резервная копия: `pg_dump --format=custom --no-owner --no-privileges`, шифрование GPG AES-256 и проверка `pg_restore --list` — см. [BACKUP_RESTORE.md](BACKUP_RESTORE.md).
- Восстановление: `pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction` при остановленном приложении; затем миграции при старте проверяют актуальность.
- Redis не входит в резервную копию (эфемерные счётчики rate limit/блокировок); после восстановления БД сессии и данные пользователей сохраняются, счётчики сбрасываются.
