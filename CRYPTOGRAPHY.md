# Криптография Aegis Vault

Реализация находится в `lib/crypto/` (`vault.ts`, `codec.ts`, `constants.ts`, `device.ts`, `password-generator.ts`), `lib/device-auth.ts`, `lib/device-store.ts` и `lib/auth-password.ts`. Используются проверенные библиотеки/API: `libsodium-wrappers-sumo`, WebCrypto (HKDF, AES-256-GCM, ECDSA P-256), `@node-rs/argon2`, `crypto.randomBytes`/`crypto.getRandomValues`. Самописных криптографических примитивов нет.

## Примитивы и параметры

| Назначение | Примитив | Параметры |
|---|---|---|
| Хеширование пароля входа | Argon2id (`@node-rs/argon2`) | memory 19 456 КиБ (19 MiB), time 2, parallelism 1, output 32 байта; соль генерирует библиотека; строка формата `$argon2id$...` |
| Вывод KEK мастер-пароля | Argon2id v1.3 (`libsodium.crypto_pwhash`, `ALG_ARGON2ID13`) | opslimit = 3, memlimit = 64 MiB, parallelism = 1, соль 16 байт, выход 32 байта |
| Шифрование ключа/данных | XChaCha20-Poly1305 IETF (`libsodium.crypto_aead_xchacha20poly1305_ietf_*`) | ключ 32 байта, nonce 24 байта (случайный на каждое шифрование), тег Poly1305 16 байт |
| Конверт Vault Key для устройства | WebCrypto AES-256-GCM | ключ 32 байта (non-extractable `CryptoKey`), nonce 12 байт (свежий на каждое шифрование), тег 16 байт, AAD контекста устройства |
| Подпись challenge устройства | WebCrypto ECDSA P-256 / SHA-256 | пара ключей генерируется локально; private key non-extractable; публичный ключ SPKI (base64url), подпись WebCrypto `ieee-p1363` (64 байта, base64url) |
| Вывод KEK ключа восстановления | HKDF-SHA-256 (WebCrypto `deriveBits`) | IKM = 32-байтный ключ восстановления, salt 32 случайных байта, info = `aegis-v1-recovery-key`, выход 32 байта |
| Генерация ключей/токенов/nonce | `libsodium.randombytes_buf`, `crypto.randomBytes` / `crypto.getRandomValues` | CSPRNG ОС |
| Генератор паролей | `crypto.getRandomValues` + rejection sampling | равномерное распределение по алфавиту; без `Math.random` |
| Контрольная сумма ключа восстановления | SHA-256 (libsodium `crypto_hash_sha256`) | первые 3 байта (24 бита) |

Версия криптоформата: `cryptoVersion = "v1"` (константа `CRYPTO_VERSION`). Неизвестная версия отклоняется (`UNSUPPORTED_VERSION`).

## Иерархия ключей

```
Мастер-пароль (только в браузере)
   │  Argon2id13(salt 16 Б, ops=3, mem=64 МиБ, p=1)
   ▼
KEK_master (32 Б) ──XChaCha20-Poly1305──► vault_key_envelope (ciphertext, nonce, salt, параметры KDF)
                                              │ расшифровывается в браузере
                                              ▼
                                         vault_key (32 Б, случайный)
                                              │
              ┌───────────────────────────────┼───────────────────────────────┐
              │ XChaCha20-Poly1305            │ XChaCha20-Poly1305            │ XChaCha20-Poly1305
              ▼                               ▼                               ▼
     записи (vault_item),            заметки (note),                  категории, теги,
     ревизии (item_revision)         блокноты (notebook)              блокноты
     AAD: aegis:v1:item:<uid>:<id>   AAD: aegis:v1:note:<uid>:<id>    AAD: aegis:v1:<kind>:<uid>:<id>

Ключ восстановления (256 бит + 24 бита контрольной суммы, base32)
   │  HKDF-SHA-256(salt 32 Б, info="aegis-v1-recovery-key")
   ▼
KEK_recovery (32 Б) ──XChaCha20-Poly1305──► recovery_key_metadata (конверт vault_key)

Доверенное устройство (только локально в IndexedDB, non-extractable CryptoKey)
   ├─ Device Unlock Key (AES-256-GCM, 32 Б) ──► trusted_device_envelope (копия vault_key на сервере)
   └─ Device Signing Key (ECDSA P-256 / SHA-256) ──► подпись challenge; на сервере только public key
```

- `vault_key` генерируется в браузере при активации (`generateVaultKey`, 32 случайных байта) и существует в открытом виде только в памяти разблокированной вкладки.
- Оба конверта содержат зашифрованный один и тот же `vault_key`. Смена мастер-пароля переупаковывает `vault_key` новым KEK (старый пароль не нужен для данных, только для проверки/разблокировки); ключ восстановления при этом не меняется. Ротация ключа восстановления генерирует новый ключ восстановления и переупаковывает `vault_key` в новый `recoveryEnvelope`.
- Если у злоумышленника есть конверт, но нет мастер-пароля или ключа восстановления, он может лишь пытаться подобрать секрет офлайн (Argon2id для мастер-пароля; 256-битный ключ восстановления практически не подбирается). Device envelope дополнительно защищён 256-битным AES-GCM ключом устройства, который на сервер не передаётся; без локального `CryptoKey` конверт бесполезен.
- Мастер-пароль остаётся обязательным при активации и всегда доступен как основной способ разблокировки на любом устройстве; галочка «Запомнить это устройство» только добавляет device envelope и локальные ключи для автоматической разблокировки в этом браузерном профиле.

## Формат ключа восстановления

- 32 случайных байта ключевого материала + 3 байта контрольной суммы SHA-256(ключ)[0..3] = 35 байт.
- Кодирование base32 (RFC 4648 без padding) алфавитом `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (32 символа; исключены `I`, `O`, `0`, `1`). 35 байт → 56 символов.
- Отображение: 14 групп по 4 символа через дефис: `XXXX-XXXX-...-XXXX`. При вводе регистр, пробелы и дефисы игнорируются (`base32Decode`).
- При разборе проверяется длина (35 байт) и контрольная сумма; несовпадение → `INVALID_RECOVERY_KEY` без деталей.
- В БД ключ восстановления не хранится — только зашифрованный им конверт `vault_key` в `recovery_key_metadata`.

## Admin-assisted recovery

Администратор участвует только в workflow подтверждения (создаёт заявку с TTL 30 минут) и не получает возможности расшифровать хранилище или завершить восстановление вместо пользователя. Криптографическая модель не меняется:

1. Пользователь видит заявку на экране блокировки, подтверждает её паролем входа (не мастер-паролем) и одноразовым токеном. Токен генерируется сервером из 256 случайных бит (base64url), передаётся только аутентифицированному владельцу по `GET /api/vault/recovery/pending?issue=1`; в БД хранится только `SHA-256(token)`. Токен одноразовый и привязан к `status = pending` и сроку заявки.
2. В браузере пользователь вводит ключ восстановления. `parseRecoveryKey` проверяет формат и контрольную сумму, `unwrapVaultKeyWithRecovery` выводит `KEK_recovery` через HKDF-SHA-256 и расшифровывает `recovery_key_metadata` с AAD `aegis:v1:recovery-envelope:<vaultId>`, получая исходный `vault_key`. Промежуточные `recoveryBytes` и `KEK_recovery` обнуляются в `finally`.
3. Пользователь задаёт новый мастер-пароль. Браузер выводит новый `KEK_master` через Argon2id (новая случайная соль) и перешифровывает **тот же** `vault_key` в новый `masterEnvelope` (`XChaCha20-Poly1305`, новый nonce, AAD `aegis:v1:key-envelope:<vaultId>`). `vault_key` не меняется, поэтому все существующие записи, заметки и другие объекты остаются расшифровываемыми без перешифрования данных.
4. `POST /api/vault/recovery/[id]/complete` отправляет только новый `masterEnvelope` и `expectedKeyVersion`. Сервер в одной транзакции заменяет `vault_key_envelope`, увеличивает `vault.key_version`, помечает заявку `completed` и отзывает остальные сессии. `recovery_key_metadata` не изменяется, новый ключ восстановления не выдаётся; при необходимости ротация выполняется отдельно в разделе «Безопасность».
5. `expectedKeyVersion` защищает от перезаписи более нового мастер-конверта: если за время заявки мастер-пароль уже менялся, завершение отклоняется с 409, заявка помечается `failed`. Обычная смена мастер-пароля и ротация ключа восстановления отменяют активные заявки.

Сервер видит только зашифрованный `masterEnvelope`, метаданные заявки и SHA-256 токена; мастер-пароль, ключ восстановления и `vault_key` в API и БД не попадают. В памяти браузера распакованный `vault_key` хранится в `useRef` до завершения операции и обнуляется при размонтировании формы, если восстановление не завершено; после успеха владельцем ключа становится `VaultProvider`.

## Доверенные устройства (Remember this device)

- `createDeviceIdentity` генерирует локально `deviceId` (UUID), ECDSA P-256 key pair (`extractable: false`, private key только в памяти/IndexedDB) и AES-256-GCM `unlockKey` (`extractable: false`). Публичный ключ экспортируется в SPKI и отправляется на сервер; private signing key и unlock key никогда не передаются.
- Vault Key оборачивается `wrapVaultKeyForDevice`: AES-256-GCM, случайный 96-битный nonce на каждое шифрование, AAD `aegis:v1:device-envelope:<userId>:<vaultId>:<deviceId>:AES-256-GCM:<keyVersion>`. Версия ключа входит в AAD; при обычной смене мастер-пароля Vault Key не меняется и устройства продолжают работать, при recovery все устройства отзываются.
- Автоматическая разблокировка: сервер выдаёт случайный challenge (32 байта, ≥256 бит) с TTL 60 с, привязанный к `userId`, `deviceId`, `sessionId`, `purpose=auto_unlock` и `origin`; в БД хранится только SHA-256 challenge. Клиент подписывает каноническое сообщение `aegis:v1:device-auth:<purpose>:<userId>:<deviceId>:<sessionId>:<origin>:<challengeId>:<challenge>` ключом ECDSA P-256/SHA-256. Сервер проверяет SPKI-ключ, владение устройством и привязки, атомарно помечает challenge использованным и только затем возвращает device envelope. Клиент расшифровывает его локальным `unlockKey`.
- В IndexedDB (`aegis-trusted-devices`, store `credentials`) хранятся только non-extractable `CryptoKey` и несекретные метаданные (`deviceId`, `vaultId`, `name`, `publicKey`, timestamps); сырые байты ключей, Vault Key, мастер-пароль и Recovery Key не сохраняются в localStorage/sessionStorage/IndexedDB/cookies. При выходе Vault Key и расшифрованные данные очищаются из памяти, локальные ключи устройства сохраняются, если устройство зарегистрировано; при отзыве/очистке сайта/необратимой ошибке они удаляются.
- **Ограничение:** `extractable: false` запрещает извлечение ключа через Web Crypto, но не защищает от вредоносного JavaScript того же origin (XSS), расширений браузера или компрометации профиля/ОС, пока хранилище разблокировано. CSP с nonce снижает риск XSS, но не устраняет эту модель угроз.

## AAD и привязка контекста

AAD (associated authenticated data) передаётся в XChaCha20-Poly1305 и проверяется при расшифровке; подмена AAD приводит к ошибке аутентификации.

| Объект | AAD |
|---|---|
| Конверт мастер-пароля | `aegis:v1:key-envelope:<vaultId>` |
| Конверт восстановления | `aegis:v1:recovery-envelope:<vaultId>` |
| Конверт Vault Key для устройства | `aegis:v1:device-envelope:<userId>:<vaultId>:<deviceId>:<algorithm>:<keyVersion>` |
| Запись | `aegis:v1:item:<userId>:<id>` |
| Ревизия записи | `aegis:v1:item:<userId>:<itemId>` |
| Категория | `aegis:v1:category:<userId>:<id>` |
| Тег | `aegis:v1:tag:<userId>:<id>` |
| Заметка | `aegis:v1:note:<userId>:<id>` |
| Блокнот | `aegis:v1:notebook:<userId>:<id>` |

Привязка к `userId` и `id` не позволяет серверу или пользователю подменить шифротекст между объектами/пользователями: даже при перестановке строк в БД расшифровка в браузере не пройдёт проверку тега.

## Формат шифротекста и ограничения

- В API и БД: `{ ciphertext: base64, nonce: base64, cryptoVersion: "v1" }`. `ciphertext` включает 16-байтный тег Poly1305 в конце (формат libsodium).
- Nonce: 24 случайных байта на каждое шифрование; повторное использование nonce не выполняется (вероятность коллизии для случайных 192-битных nonce пренебрежимо мала).
- Открытый текст — UTF-8 JSON (`encryptJson`/`decryptJson`) для payload'ов; для байтовых данных есть `encryptBytes`/`decryptBytes`. Записи хранилища используют версионированный payload `schemaVersion: 2` с `typeSpecificData` и `customFields`; старые плоские payload'ы расшифровываются тем же ключом и приводятся к v2 на клиенте без перешифрования на сервере. Криптографическая схема, AAD и формат шифротекста не менялись.
- Максимальный размер открытого текста одного payload — 512 КиБ (`MAX_PAYLOAD_BYTES`); шифротекст ограничен 512 КиБ + 16 байт. Превышение → `PAYLOAD_TOO_LARGE` (на клиенте) или 413/валидация (на сервере).
- Nonce декодируется строго 24 байта, шифротекст — от 16 байт; ключ — строго 32 байта. Ошибки возвращаются как `VaultCryptoError` с кодом (`INVALID_ENVELOPE`, `INVALID_PAYLOAD`, `INVALID_RECOVERY_KEY`, `DECRYPT_FAILED`, `UNSUPPORTED_VERSION`, `PAYLOAD_TOO_LARGE`).
- При активации/смене мастер-пароля проверяются границы параметров Argon2id: ops 2..10, память 19..256 МиБ; `kdfParallelism` = 1. Сервер валидирует схему конверта, но не выполняет KDF.

## Управление ключами в браузере

- `vault_key` хранится в `useRef<Uint8Array>` внутри `VaultProvider`; не пишется в `localStorage`, `sessionStorage`, `IndexedDB`, cookies или URL. (В IndexedDB для доверенного устройства хранится только зашифрованный сервером envelope и non-extractable ключи устройства, но не сам `vault_key`.)
- При блокировке (вручную, по бездействию, при выходе, при перезагрузке страницы) ключ и производные массивы обнуляются `sodium.memzero`; React-состояние с расшифрованными данными очищается.
- libsodium-wrappers-sumo использует WebAssembly, поэтому CSP должен разрешать `'wasm-unsafe-eval'` в `script-src` (это не разрешает `eval` JavaScript).
- `deriveMasterKek` возвращает новый `Uint8Array`; после разворачивания конверта промежуточные KEK/ключи обнуляются в `finally`.
- Строки (мастер-пароль, пароль входа, ключ восстановления в поле ввода) не подлежат обнулению в JS; они существуют в памяти до сборки мусора. Это ограничение среды браузера.
- При ошибке расшифровки записи (например, повреждённый шифротекст или несовпадение AAD) запись не отображается как валидная; счётчик ошибок показывается пользователю, данные не отправляются на сервер.

## Генератор паролей и фраз

- `generatePassword`: выбор символов из включённых классов (`lowercase`, `uppercase`, `digits`, `symbols`) с равномерным `randomInt` (rejection sampling по 32-битному диапазону), опциональным исключением неоднозначных символов (`I`, `l`, `1`, `O`, `0`, `o`), обязательным включением хотя бы одного символа каждого выбранного класса (перемешивание Фишера—Йетса на CSPRNG).
- `generatePassphrase`: выбор слов из встроенного словаря (`lib/crypto/wordlist.ts`), настраиваемое число слов, разделитель, капитализация, добавление цифры.
- Оценка энтропии (`estimatePasswordEntropy`, `estimatePasswordOptionsEntropy`, `estimatePassphraseEntropy`) используется только для индикатора стойкости в UI и не влияет на безопасность. Генерация происходит целиком в браузере; значения не отправляются на сервер. Кнопка копирования использует `lib/clipboard.ts` с попыткой очистки буфера обмена через 30 секунд (если браузер разрешает).

## Проверка

Модульные тесты: `tests/unit/crypto.test.ts`, `tests/unit/codec.test.ts`, `tests/unit/device-crypto.test.ts` (конверты, уникальность nonce, AAD, ключ восстановления, генератор, rewrap того же `vault_key` с сохранением recovery-envelope, device wrap/unwrap, подмена AAD/шифротекста/ключа, ECDSA-подпись), интеграционные — `tests/integration/vault.test.ts`, `tests/integration/users.test.ts`, `tests/integration/recovery.test.ts`, `tests/integration/devices.test.ts` (активация с/без устройства, challenge/verify, replay/expiry/подпись/сессия/чужой аккаунт, атомарность, конкурентные регистрация/проверка/отзыв, recovery, смена мастер-пароля); E2E — `tests/e2e/vault.spec.ts`, `tests/e2e/passkey.spec.ts`, `tests/e2e/trusted-device.spec.ts` (автозапуск, другой профиль, очистка данных, отзыв, смена мастер-пароля, recovery с отзывом устройств и повторной регистрацией; полный сценарий доверенного устройства также проверен в Firefox и WebKit через `npm run test:e2e:cross-browser`); проверки отсутствия открытого текста в БД/API/логах — `tests/security/data-protection.test.ts`. Полный отчёт — [AUDIT_REPORT.md](AUDIT_REPORT.md).
