# HTTP API Aegis Vault

Базовый URL: `APP_URL` (например, `https://vault.example.com`). Все ответы — JSON, кроме `204/пустых` случаев; ответы API содержат `Cache-Control: no-store`. Аутентификация — HttpOnly cookie сессии Better Auth (`aegis.session_token`). Мастер-пароль и ключ хранилища в API не передаются: сервер получает и отдаёт только шифротексты и метаданные.

## Общие правила

### Формат ошибок

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Проверьте введённые данные" } }
```

Для 429 добавляется `retryAfter` (секунды) и заголовок `Retry-After`. Сообщения не содержат stack trace, деталей Zod или введённых значений.

| HTTP | Код | Когда |
|---|---|---|
| 400 | `BAD_REQUEST` / `VALIDATION_ERROR` | Некорректный JSON, не прошла Zod-схема (схемы строгие, лишние поля запрещены) |
| 401 | `UNAUTHORIZED` | Нет/недействительна сессия, пользователь заблокирован или не активен |
| 401 | `INVALID_CREDENTIALS` | Неверный логин/пароль, неизвестный пользователь, заблокирован или не активирован (единый ответ) |
| 403 | `FORBIDDEN` | Нет роли `admin`, попытка операции над собой, запрещённое действие |
| 403 | `CSRF_REJECTED` | Изменяющий запрос без совпадающего `Origin` или с `Sec-Fetch-Site: cross-site` |
| 403 | `REAUTH_REQUIRED` | Неверный `adminPassword` при подтверждении админ-операции или неверный `loginPassword` при подтверждении заявки на восстановление |
| 404 | `NOT_FOUND` | Объект не найден или принадлежит другому пользователю; неверный формат ID |
| 409 | `CONFLICT` | Конфликт данных (занятый username, объект в корзине, уже активирован и т.п.) |
| 413 | `PAYLOAD_TOO_LARGE` | Тело запроса больше допустимого |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` не `application/json` |
| 429 | `RATE_LIMITED` | Превышен лимит запросов, попыток входа, блокировка аккаунта или reauth |
| 503 | `SERVICE_UNAVAILABLE` | Redis недоступен (fail-closed) или сервис временно недоступен |

### Требования к запросам

- Изменяющие методы (`POST`, `PATCH`, `PUT`, `DELETE`): `Content-Type: application/json`, заголовок `Origin`, совпадающий с origin запроса или `APP_URL`; `Sec-Fetch-Site` (если есть) — только `same-origin`/`none`. Иначе 403.
- Размер тела: обычно 8–64 КБ; активация до 1,4 МБ; создание/обновление записей и заметок до 1 МБ; payload одного объекта — до 512 КиБ открытого текста.
- ID сущностей хранилища (записи, категории, теги, блокноты, заметки, избранное) — UUID. ID пользователей/сессий/passkey Better Auth — непрозрачные строки `[A-Za-z0-9._-]{1,128}`. Неверный формат → 404.
- Шифротекст-объект (`EncryptedBlob`): `{ "ciphertext": "<base64>", "nonce": "<base64, 24 байта>", "cryptoVersion": "v1" }`.
- Rate limit (Redis, окно фиксированное): вход с IP 30/15 мин; активация/сброс 10/10 мин с IP; запись хранилища 300/60 с; синхронизация 120/60 с; конверты 20–180/60 с; аккаунт 30–120/60 с; админ-запись 60/60 с; админ-чтение 120/60 с; подтверждение пароля администратора 5/5 мин; восстановление: `pending` 120/60 с, подтверждение 20/5 мин + повторная проверка пароля входа 5/5 мин, завершение/отмена 20/60 с; лимиты Better Auth: `/sign-in/passkey` 10/60 с, `/two-factor/*` 8/60 с, `/passkey/*` 20/60 с, `/change-password` 5/300 с.

### Шифрование в API

Все поля `payload` сущностей хранилища — результат клиентского шифрования (`XChaCha20-Poly1305`, AAD `aegis:v1:<kind>:<userId>:<id>`). Сервер не расшифровывает их. Для записей внутри шифротекста используется версионированная структура `schemaVersion: 2` (`type`, `typeSpecificData`, `customFields`); API-контракт остаётся непрозрачным и не меняется. Конверты ключей передаются только в активации, при смене мастер-пароля/ключа восстановления, при завершении admin-assisted recovery и через ограниченные endpoints доверенных устройств (device envelope после проверки подписи). Сервер никогда не получает device unlock key, private signing key, plaintext Vault Key, мастер-пароль или Recovery Key; пароль входа и одноразовые токены передаются только в HTTPS-запросе и не журналируются и не возвращаются в списках/аудите.

## Аутентификация

| Метод и путь | Доступ | Тело / параметры | Ответ |
|---|---|---|---|
| `POST /api/auth/login` | Публичный (Origin + IP-лимит) | `{ username, password }` | 200 `{ twoFactorRequired: false, user: { id, username, role, twoFactorEnabled } }` + cookie сессии; или `{ twoFactorRequired: true }` + временная 2FA-cookie; 401 `INVALID_CREDENTIALS`; 429 при лимите/блокировке |
| `POST /api/auth/sign-out` | Сессия | — (Better Auth catch-all) | 200; сессия удаляется в БД |
| `GET /api/auth/get-session` | Cookie (может быть пустой) | — | Текущая сессия/пользователь или `null` |
| `POST /api/auth/two-factor/enable` | Сессия (fresh) | `{ password }` | `{ totpURI, backupCodes }` (фактор активируется после подтверждения кодом) |
| `POST /api/auth/two-factor/verify-totp` | Сессия или временная 2FA-cookie | `{ code }` | Включает 2FA либо завершает вход и выдаёт cookie сессии |
| `POST /api/auth/two-factor/verify-backup-code` | Временная 2FA-cookie | `{ code }` | Завершает вход; резервный код одноразовый |
| `POST /api/auth/two-factor/disable` | Сессия (fresh) | `{ password }` | Отключает TOTP |
| `POST /api/auth/two-factor/generate-backup-codes` | Сессия (fresh) | `{ password }` | Новые резервные коды |
| `POST /api/auth/change-password` | Сессия | `{ currentPassword, newPassword, revokeOtherSessions? }` | Меняет пароль входа (Argon2id), при необходимости отзывает другие сессии |
| `POST /api/auth/passkey/add-passkey` | Сессия (fresh) | WebAuthn-ответ (Better Auth) | Регистрирует passkey |
| `POST /api/auth/passkey/delete-passkey` | Сессия | `{ id }` (или имя метода Better Auth) | Удаляет свой passkey |
| `POST /api/auth/update-user` | Сессия | Поля профиля (например, `{ name }`) | Не позволяет менять `role`, `banned`, `status` |

**Отключённые прямые endpoints** (`disabledPaths`, возвращают 404/403): `/sign-in/username`, `/sign-in/email`, `/sign-up/email`, `/is-username-available`, `/request-password-reset`, `/reset-password`, `/send-verification-email`, `/verify-email`, `/change-email`, `/delete-user`, все `/admin/*` Better Auth (`create-user`, `list-users`, `set-role`, `ban-user`, `unban-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user`, `set-user-password`, `update-user`, `impersonate-user`, `stop-impersonating`, `has-permission`, `get-user`). Публичной регистрации нет.

## Приглашения и активация

| Метод и путь | Доступ | Тело | Ответ |
|---|---|---|---|
| `GET /api/invitation/[token]` | Публичный | — | `{ valid, purpose?, username?, expiresAt? }`; токен — 32–200 символов `[A-Za-z0-9_-]` |
| `POST /api/activation/complete` | Публичный (Origin + IP-лимит) | `{ token, loginPassword, vaultId, masterEnvelope, recoveryEnvelope, trustedDevice?, defaultCategories? }` | 201 `{ ok: true, username, trustedDeviceEnrolled }`; в одной транзакции активирует аккаунт и создаёт хранилище; `trustedDevice` (`{ deviceId, name, publicKey, algorithm: "ECDSA-P256-SHA256", envelope }`) необязателен и регистрирует доверенное устройство вместе с конвертом Vault Key; приглашение одноразовое |
| `POST /api/activation/reset` | Публичный (Origin + IP-лимит) | `{ token, loginPassword }` | 200 `{ ok: true, username }`; меняет только пароль входа, отзывает сессии, хранилище не трогает |

`masterEnvelope`: `{ ciphertext, nonce, cryptoVersion: "v1", kdf: "argon2id13", kdfOpsLimit (2..10), kdfMemLimit (19..256 МиБ), kdfParallelism: 1, salt }`.
`recoveryEnvelope`: `{ ciphertext, nonce, cryptoVersion: "v1", kdf: "hkdf-sha256", salt }`.
`defaultCategories`: до 20 элементов `{ id (uuid), payload: EncryptedBlob }`.
`trustedDevice.envelope`: `{ ciphertext, nonce, algorithm: "AES-256-GCM", keyVersion }`; `nonce` — base64 ровно 12 байт, `ciphertext` — base64 (Vault Key, зашифрованный AES-256-GCM с AAD контекста пользователя/хранилища/устройства/версии).
`loginPassword`: 12–128 символов. `token`: 32–200 символов.

## Хранилище

| Метод и путь | Доступ | Тело / запрос | Ответ |
|---|---|---|---|
| `GET /api/vault/sync` | Сессия | — | Все зашифрованные сущности пользователя: `{ vault?, envelopes?, items, itemTags/revisions?, categories, tags, notebooks, notes, favorites, ... }` (только шифротекст и метаданные связей) |
| `GET /api/vault/envelopes` | Сессия | — | `{ vaultId, keyVersion, keyVerifierInitialized, masterEnvelope, recoveryEnvelope, ... }` для разблокировки в браузере |
| `POST /api/vault/key-verifier` | Сессия | `{ keyVerifier }` | `{ ok: true, initialized }`; инициализирует подтверждение ключа для старого хранилища без `key_verifier` сразу после успешной локальной разблокировки. Атомарно и только при `key_verifier IS NULL`; повтор с тем же значением возвращает `initialized: false`, попытка записать другое значение — 409 `CONFLICT`; аудит `vault.key_verifier_initialized` |
| `PUT /api/vault/master-envelope` | Сессия | `{ masterEnvelope, loginPassword, keyVerifier }` | `{ ok: true, keyVersion }`; заменяет конверт после смены мастер-пароля, увеличивает `keyVersion` и отменяет активные заявки на восстановление; требуется подтверждение текущего ключа по сохранённому `key_verifier`; аудит `vault.master_password_changed` |
| `POST /api/vault/master-password/change` | Сессия | `{ masterEnvelope, loginPassword, keyVerifier }` | `{ ok: true, keyVersion, cancelledRecoveryRequests }`; обычная смена мастер-пароля из UI: заменяет конверт, увеличивает `keyVersion`, отменяет активные заявки на восстановление; требуется подтверждение текущего ключа по сохранённому `key_verifier`; аудит `vault.master_password_changed`/`recovery_cancelled` |
| `PUT /api/vault/recovery-envelope` | Сессия | `{ recoveryEnvelope }` | `{ ok: true }`; заменяет конверт после ротации ключа восстановления и отменяет активные заявки на восстановление; аудит `vault.recovery_key_changed`/`recovery_cancelled` |
| `POST /api/items` | Сессия | `{ id, categoryId?, payload, tags? }` | 201 `{ item }`; `tags` — до 40 `{ id, ciphertext, nonce, cryptoVersion }` |
| `PATCH /api/items/[id]` | Сессия | `{ categoryId?, payload?, tags? }` (хотя бы одно поле) | `{ item }`; при смене `payload` предыдущий шифротекст сохраняется в ревизию (до 20) |
| `DELETE /api/items/[id]` | Сессия | — | `{ item }` с `deletedAt` (мягкое удаление в корзину) |
| `POST /api/items/[id]/restore` | Сессия | — | `{ item }` (восстановление из корзины) |
| `DELETE /api/items/[id]/purge` | Сессия | — | Удаляет запись из корзины безвозвратно |
| `GET /api/items/[id]/revisions` | Сессия | — | `{ revisions: [{ id, itemId, ciphertext, nonce, cryptoVersion, createdAt }] }` |
| `POST /api/categories` | Сессия | `{ id, parentId?, payload }` | 201 `{ category }`; родитель проверяется на владельца и отсутствие цикла |
| `PATCH /api/categories/[id]` | Сессия | `{ parentId?, payload }` | `{ category }` |
| `DELETE /api/categories/[id]` | Сессия | — | Удаляет категорию (у записей `categoryId` становится `null`) |
| `DELETE /api/tags/[id]` | Сессия | — | `{ ok: true }`; удаляет только свой тег |
| `POST /api/notebooks` | Сессия | `{ id, payload }` | 201 `{ notebook }` |
| `PATCH /api/notebooks/[id]` | Сессия | `{ payload }` | `{ notebook }` |
| `DELETE /api/notebooks/[id]` | Сессия | — | Удаляет блокнот (у заметок `notebookId` становится `null`) |
| `POST /api/notes` | Сессия | `{ id, notebookId?, payload, tags? }` | 201 `{ note }` |
| `PATCH /api/notes/[id]` | Сессия | `{ notebookId?, payload?, tags? }` | `{ note }` |
| `DELETE /api/notes/[id]` | Сессия | — | `{ note }` с `deletedAt` (в корзину) |
| `POST /api/notes/[id]/restore` | Сессия | — | `{ note }` |
| `DELETE /api/notes/[id]/purge` | Сессия | — | Удаляет заметку из корзины безвозвратно |
| `POST /api/favorites` | Сессия | `{ targetType: "item" \| "note", targetId }` | `{ favorite }`; target должен принадлежать пользователю |
| `DELETE /api/favorites` | Сессия | `{ targetType, targetId }` | `{ ok: true }` |
| `DELETE /api/trash` | Сессия | — | `{ ok: true, items, notes }`; безвозвратно очищает только свою корзину |

Чужие объекты и несуществующие ID возвращают 404. Все DTO содержат только шифротекст и метаданные, без открытых полей payload.

## Аккаунт

| Метод и путь | Доступ | Тело | Ответ |
|---|---|---|---|
| `GET /api/account/sessions` | Сессия | — | `{ sessions: [{ id, ipAddress, userAgent, createdAt, expiresAt, current }] }` |
| `DELETE /api/account/sessions` | Сессия | — | `{ ok: true, revoked }`; завершает все сессии, кроме текущей |
| `DELETE /api/account/sessions/[id]` | Сессия | — | `{ ok: true, revoked: 1 }`; только своя сессия; текущую завершить нельзя (403) |
| `GET /api/account/passkeys` | Сессия | — | `{ passkeys: [{ id, name, deviceType, backedUp, createdAt, aaguid }] }` |
| `DELETE /api/account/passkeys/[id]` | Сессия | — | `{ ok: true }`; только свой passkey, иначе 404 |

## Администрирование

Все маршруты `/api/admin/*` требуют активную сессию с ролью `admin` (иначе 403). Для изменяющих операций дополнительно требуется поле `adminPassword` — пароль входа администратора (повторная проверка через Better Auth; лимит 5 попыток / 5 минут; ошибка → 403 `REAUTH_REQUIRED`). Операции над собственной учётной записью (блокировка, удаление, отзыв текущей сессии) запрещены (403).

| Метод и путь | Тело / запрос | Ответ |
|---|---|---|
| `GET /api/admin/dashboard` | — | Статистика: пользователи, активные/заблокированные, сессии, события, размеры и т.п. |
| `GET /api/admin/users` | — | `{ users: AdminUserDTO[] }` (без хешей паролей и токенов; содержит `recoveryConfigured` и `activeRecovery`) |
| `POST /api/admin/users` | `{ username, adminPassword }` | 201 `{ user: { id, username, role: "user", status: "pending" }, inviteUrl, expiresAt }`; ссылка активации (TTL 48 ч) |
| `POST /api/admin/users/[id]/access-link` | `{ adminPassword }` | `{ inviteUrl, expiresAt, purpose: "activate" \| "reset" }`; для pending — активация (48 ч), для active — сброс пароля входа (24 ч); прежние неиспользованные ссылки инвалидируются |
| `POST /api/admin/users/[id]/block` | `{ adminPassword, action: "block" \| "unblock", reason? }` | `{ ok: true }`; блокировка удаляет все сессии пользователя |
| `POST /api/admin/users/[id]/revoke-sessions` | `{ adminPassword }` | `{ ok: true, revoked }` |
| `DELETE /api/admin/users/[id]` | `{ adminPassword }` | `{ ok: true }`; каскадное удаление данных пользователя |
| `GET /api/admin/sessions` | — | `{ sessions: [{ id, userId, username, ipAddress, userAgent, createdAt, expiresAt, isCurrent, current }] }` (без токенов сессий) |
| `DELETE /api/admin/sessions/[id]` | `{ adminPassword }` | `{ ok: true }`; нельзя отозвать собственную текущую сессию |
| `GET /api/admin/audit` | `?page=&pageSize=&userId=&action=` | `{ logs, total, page, pageSize, events }`; `events` — последние события безопасности на первой странице |
| `GET /api/admin/policy` | — | `{ policy: { vaultAutoLockMinutes, loginMaxAttempts, loginWindowMinutes, loginLockMinutes } }` |
| `PUT /api/admin/policy` | `{ adminPassword, vaultAutoLockMinutes (1..240), loginMaxAttempts (3..20), loginWindowMinutes (1..120), loginLockMinutes (1..240) }` | `{ policy }` |
| `GET /api/admin/system` | — | Состояние системы (версии, БД, Redis, счётчики) без секретов |
| `GET /api/admin/updates` | `?refresh=1` (необязательно) | Статус обновлений: текущая версия, последние релизы GitHub, список изменений, наличие системного помощника, состояние запроса на обновление (`updates/helper.json`, `updates/request.json`, `updates/status.json`) |
| `POST /api/admin/updates` | `{ adminPassword }` | Записывает запрос на установку последнего релиза в `updates/request.json` (только если системный помощник установлен и установлена не последняя версия); 403 `REAUTH_REQUIRED` при неверном пароле; 409 `CONFLICT` для дубля или отсутствующего помощника; аудит `admin.update_requested` |
| `GET /api/admin/backup` | — | `{ backups: StoredBackupInfo[] }` (файлы на сервере зашифрованы AES-256-GCM) |
| `POST /api/admin/backup` | `{ adminPassword }` | 201 `{ ok: true, backup }`; создаёт зашифрованную копию на сервере |
| `POST /api/admin/backup/[name]` | `{ adminPassword }` | 200 — открытый JSON копии для скачивания (`Content-Disposition: attachment`); требуется подтверждение пароля администратора; аудит `admin.database_backup_downloaded` |
| `POST /api/admin/backup/[name]/restore` | `{ adminPassword }` | `{ ok: true, restoredTables, rowCount, name, safetyBackup }`; восстановление из серверной копии |
| `POST /api/admin/backup/restore` | `{ adminPassword, backup }` | `{ ok: true, restoredTables, rowCount, safetyBackup }`; восстановление из загруженного JSON |

`username`: 3–32 символа, латиница/цифры/точка/дефис/подчёркивание, приводится к нижнему регистру. `id` пользователя — непрозрачный ID Better Auth (не UUID).

## Восстановление доступа (admin-assisted recovery)

Администратор может инициировать заявку на восстановление мастер-пароля пользователя, но не может завершить восстановление вместо него: пользователь сам подтверждает заявку паролем входа, вводит свой ключ восстановления и новый мастер-пароль в браузере. Сервер оперирует только зашифрованным конвертом и не получает `vault_key` или мастер-пароль. Vault Key при восстановлении не меняется: новый мастер-пароль перешифровывает тот же ключ, `recovery_key_metadata` остаётся прежним.

Статусы заявки: `pending` → `confirmed` → `completed`; в любой момент активная заявка может стать `cancelled` или `expired`, при конфликте версии — `failed`. TTL заявки — 30 минут. У пользователя одновременно может быть только одна активная заявка (`pending`/`confirmed`).

`RecoveryRequestDTO`: `{ id, status, createdAt, expiresAt, confirmedAt, completedAt, cancelledAt, initiatedBy: { id, username }, token? }`. Поле `token` присутствует только в ответе `GET /api/vault/recovery/pending?issue=1` для `pending`-заявки. `tokenHash` и сырой токен никогда не возвращаются администратору и не попадают в аудит.

### Администратор

| Метод и путь | Тело / запрос | Ответ |
|---|---|---|
| `GET /api/admin/users/[id]/recovery` | — | `{ vaultConfigured, recoveryConfigured, activeRequest, lastCompletedAt, history }`; `history` — последние 30 заявок пользователя, `lastCompletedAt` — последнее завершённое восстановление за всё время |
| `POST /api/admin/users/[id]/recovery` | `{ adminPassword }` | 201 `{ request }`; создаёт `pending`-заявку с TTL 30 минут. 400, если хранилище или ключ восстановления не настроены; 409, если активная заявка уже есть; 403 `REAUTH_REQUIRED` |
| `GET /api/admin/recovery/[id]` | — | `{ request }`; 404 для неизвестной заявки |
| `POST /api/admin/recovery/[id]/cancel` | `{ adminPassword }` | `{ request }` со статусом `cancelled`; 409 для завершённой/истёкшей/отменённой заявки |

### Пользователь

| Метод и путь | Тело / запрос | Ответ |
|---|---|---|
| `GET /api/vault/recovery/pending` | `?issue=1` (необязательно) | `{ request: RecoveryRequestDTO \| null, vaultConfigured, recoveryConfigured }`. Без `issue=1` токен не выдаётся. С `issue=1` для `pending`-заявки сервер генерирует свежий одноразовый токен (256 бит, base64url), сохраняет только его SHA-256 и возвращает сырой токен в `request.token`; для `confirmed` токен не выдаётся |
| `POST /api/vault/recovery/[id]/confirm` | `{ token, loginPassword }` | 200 `{ request }` (`confirmed`); проверяет одноразовый токен и пароль входа пользователя (не мастер-пароль); неверный пароль → 403 `REAUTH_REQUIRED`; неверный/просроченный токен или заявка → 400; чужая заявка → 404; повторное подтверждение → 400 |
| `POST /api/vault/recovery/[id]/complete` | `{ masterEnvelope, expectedKeyVersion }` | `{ ok: true, keyVersion, revokedSessions, revokedDevices }`; принимает новый `masterEnvelope` (тот же Vault Key, перешифрованный новым мастер-паролем), увеличивает `keyVersion`, переводит заявку в `completed`, удаляет все сессии пользователя, кроме текущей, и отзывает все доверенные устройства (`revokedDevices`), требуя повторной регистрации. 400 при истечении срока; 409 если заявка уже завершена, ещё не подтверждена или `expectedKeyVersion` не совпадает с текущей версией (заявка → `failed`); 404 для чужой/неизвестной заявки |
| `POST /api/vault/recovery/[id]/cancel` | — | 200 `{ request }` (`cancelled`); пользователь может отклонить только свою активную заявку; 409 для завершённой/истёкшей |

Обычная смена мастер-пароля (`POST /api/vault/master-password/change`, `PUT /api/vault/master-envelope`) и ротация ключа восстановления (`PUT /api/vault/recovery-envelope`) автоматически отменяют активные заявки пользователя. Завершение восстановления пишет аудит `recovery_completed`, `vault_key_rewrapped` и `master_password_changed`, а также `device.revoked` по каждому отозванному устройству; обычная смена мастер-пароля — `vault.master_password_changed`; события заявок — `admin_recovery_initiated`, `recovery_user_notified`, `recovery_confirmed`, `recovery_cancelled`, `recovery_expired`, `recovery_failed`. Секреты и токены в аудит не попадают.

## Доверенные устройства и автоматическая разблокировка

Мастер-пароль обязателен для каждого нового пользователя и не может быть пропущен галочкой «Запомнить это устройство»: при активации всегда передаются `masterEnvelope` и `recoveryEnvelope`. Галочка только добавляет необязательную регистрацию текущего браузерного профиля. Сервер хранит публичный ключ подписи и AES-256-GCM конверт Vault Key; device unlock key и private signing key остаются локально в IndexedDB как неэкспортируемые `CryptoKey`. Автоматическая разблокировка подтверждается одноразовым challenge с ECDSA P-256/SHA-256 подписью; совпадение cookie, User-Agent, device ID или названия браузера не считается доказательством владения устройством.

| Метод и путь | Доступ | Тело / запрос | Ответ |
|---|---|---|---|
| `GET /api/account/devices` | Сессия | — | `{ devices: TrustedDeviceDTO[] }`; только метаданные своих устройств (`id, name, browser, os, status, enrolledAt, lastVerifiedAt, revokedAt`), без публичного ключа/конверта/секретов |
| `POST /api/account/devices` | Сессия (Origin, user rate limit 10/60 с) | `{ deviceId (uuid), name?, publicKey, algorithm, envelope }` | 201 `{ device }`; регистрирует устройство и конверт для уже разблокированного Vault Key; 409 при повторном `deviceId`; SPKI P-256 и параметры конверта валидируются |
| `PATCH /api/account/devices/[id]` | Сессия (Origin) | `{ name }` | `{ device }`; переименование только своего устройства, чужое → 404 |
| `POST /api/account/devices/[id]/disable` | Сессия (Origin) | — | `{ device }` (`status: "disabled"`); удаляет device envelope и challenge, автоматическая разблокировка запрещена; обычные сессии не завершаются |
| `POST /api/account/devices/[id]/revoke` | Сессия (Origin) | — | `{ device, revokedSessions }`; помечает устройство `revoked`, удаляет конверт/вызовы/связи, завершает связанные с устройством сессии, кроме текущей |
| `POST /api/account/devices/[id]/challenge` | Сессия (Origin, user rate limit 60/60 с) | `{ purpose: "auto_unlock" }` | `{ challengeId, challenge (base64url, 32 случайных байта), expiresAt (TTL ≤ 60 с), origin, purpose, sessionId }`; challenge привязан к пользователю, устройству, сессии, purpose и origin; в БД только SHA-256 |
| `POST /api/account/devices/[id]/verify` | Сессия (Origin, user rate limit 30/60 с) | `{ challengeId, challenge, signature }` | `{ deviceId, vaultId, envelope: { ciphertext, nonce, algorithm, keyVersion } }`; проверяет подпись ECDSA P-256/SHA-256 (WebCrypto `ieee-p1363`) по публичному ключу устройства, атомарно потребляет challenge, обновляет `lastVerifiedAt` и связывает сессию с устройством; возвращает только зашифрованный конверт |
| `GET /api/admin/users/[id]/devices` | Администратор | — | `{ devices }` — метаданные доверенных устройств пользователя для аудита/поддержки; без публичного ключа, конверта, challenge и секретов; администратор не может создавать устройства за пользователя |

Ошибки: неизвестное/чужое устройство или challenge → 404; отозванное/отключённое устройство, неверная подпись, истёкший/уже использованный challenge, несовпадение привязки сессии/origin/purpose → 400/403 без выдачи envelope. Аудит: `device.enrolled`, `device.renamed`, `device.disabled`, `device.revoked`, `device.auto_unlock_verified`, `device.verification_failed` (без challenge, подписи и ключей). При ошибке auto-unlock клиент очищает локальный credential при необратимой ошибке и показывает обычную форму мастер-пароля с возможностью повторной регистрации.

## Служебное

| Метод и путь | Доступ | Ответ |
|---|---|---|
| `GET /api/health` | Публичный | 200 `{ status: "ok", checks: { database: true, redis: true }, timestamp }` или 503 `{ status: "degraded", checks: { database, redis }, timestamp }` |

## Примеры

Вход (с сохранением cookie):

```bash
curl -i -c cookies.txt -X POST https://vault.example.com/api/auth/login \
  -H 'Content-Type: application/json' -H 'Origin: https://vault.example.com' \
  -d '{"username":"alice","password":"<пароль входа>"}'
```

Создание записи (шифротекст подготовлен в браузере):

```bash
curl -b cookies.txt -X POST https://vault.example.com/api/items \
  -H 'Content-Type: application/json' -H 'Origin: https://vault.example.com' \
  -d '{"id":"<uuid>","categoryId":null,"payload":{"ciphertext":"<base64>","nonce":"<base64>","cryptoVersion":"v1"},"tags":[]}'
```

Создание пользователя администратором (требуется подтверждение пароля):

```bash
curl -b admin-cookies.txt -X POST https://vault.example.com/api/admin/users \
  -H 'Content-Type: application/json' -H 'Origin: https://vault.example.com' \
  -d '{"username":"bob","adminPassword":"<пароль входа администратора>"}'
```
