import {
  ITEM_SCHEMA_VERSION,
  type CustomField,
  type CustomFieldType,
  type ItemFieldValue,
  type ItemType,
  type ItemTypeData,
  type LegacyVaultItemPayload,
  type RecoveryCode,
  type VaultItemPayload,
} from "@/lib/types";

export type ItemGroupId = "credentials" | "infrastructure" | "personal" | "other";

export type ItemIconName =
  | "globe"
  | "key"
  | "key-round"
  | "server"
  | "terminal"
  | "database"
  | "cloud"
  | "mail"
  | "wifi"
  | "file-text"
  | "shield-check"
  | "list-checks"
  | "credit-card"
  | "id-card"
  | "badge-check"
  | "wallet"
  | "settings"
  | "box";

export type ItemFieldKind =
  | "text"
  | "password"
  | "textarea"
  | "url"
  | "email"
  | "tel"
  | "number"
  | "date"
  | "select"
  | "checkbox"
  | "ssh_key_ref"
  | "recovery_codes";

export type ItemFieldOption = { value: string; label: string };

export type ItemFieldDef = {
  key: string;
  label: string;
  kind: ItemFieldKind;
  required?: boolean | ((data: ItemTypeData) => boolean);
  secret?: boolean;
  placeholder?: string;
  hint?: string;
  options?: ItemFieldOption[];
  defaultValue?: string;
  maxLength?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  rows?: number;
  section?: string;
  showWhen?: (data: ItemTypeData) => boolean;
  copyable?: boolean;
  openUrl?: boolean;
  generatePassword?: boolean;
  warning?: (data: ItemTypeData) => string | null;
};

export type ItemTypeDef = {
  type: ItemType;
  label: string;
  shortLabel: string;
  description: string;
  group: ItemGroupId;
  icon: ItemIconName;
  schemaVersion: number;
  fields: ItemFieldDef[];
};

export const ITEM_GROUPS: Array<{ id: ItemGroupId; label: string }> = [
  { id: "credentials", label: "Учётные данные" },
  { id: "infrastructure", label: "Серверы и разработка" },
  { id: "personal", label: "Личные данные" },
  { id: "other", label: "Другое" },
];

export const CUSTOM_FIELD_TYPES: Array<{ value: CustomFieldType; label: string }> = [
  { value: "text", label: "Текст" },
  { value: "secret", label: "Секрет" },
  { value: "multiline", label: "Многострочный текст" },
  { value: "number", label: "Число" },
  { value: "url", label: "URL" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Телефон" },
  { value: "date", label: "Дата" },
  { value: "boolean", label: "Да / Нет" },
];

const CUSTOM_FIELD_TYPE_VALUES = new Set(CUSTOM_FIELD_TYPES.map((item) => item.value));

export function getString(data: ItemTypeData | undefined, key: string): string {
  const value = data?.[key];
  return typeof value === "string" ? value : "";
}

export function getRecoveryCodes(data: ItemTypeData | undefined, key = "codes"): RecoveryCode[] {
  const value = data?.[key];
  return Array.isArray(value) ? value : [];
}

export function isFieldVisible(field: ItemFieldDef, data: ItemTypeData): boolean {
  return field.showWhen ? field.showWhen(data) : true;
}

export function isFieldRequired(field: ItemFieldDef, data: ItemTypeData): boolean {
  if (typeof field.required === "function") return field.required(data);
  return Boolean(field.required);
}

function when(key: string, values: string | string[]): (data: ItemTypeData) => boolean {
  const allowed = Array.isArray(values) ? values : [values];
  return (data) => allowed.includes(getString(data, key));
}

function requiredWhen(key: string, values: string | string[]): (data: ItemTypeData) => boolean {
  return when(key, values);
}

const AUTH_METHODS: ItemFieldOption[] = [
  { value: "api_key", label: "API Key" },
  { value: "bearer", label: "Bearer Token" },
  { value: "oauth_client_credentials", label: "OAuth Client Credentials" },
  { value: "basic", label: "Basic Authentication" },
  { value: "hmac", label: "HMAC Secret" },
  { value: "custom_header", label: "Custom Header" },
  { value: "other", label: "Other" },
];

const CONNECTION_TYPES: ItemFieldOption[] = [
  { value: "ssh", label: "SSH" },
  { value: "sftp", label: "SFTP" },
  { value: "rdp", label: "RDP" },
  { value: "web", label: "Web Console / HTTPS" },
  { value: "other", label: "Other" },
];

const SERVER_AUTH_METHODS: ItemFieldOption[] = [
  { value: "password", label: "Password" },
  { value: "ssh_key", label: "SSH Private Key" },
  { value: "ssh_certificate", label: "SSH Certificate" },
  { value: "ssh_agent", label: "SSH Agent / внешний агент" },
];

const DB_TYPES: ItemFieldOption[] = [
  { value: "postgres", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "mariadb", label: "MariaDB" },
  { value: "mssql", label: "Microsoft SQL Server" },
  { value: "sqlite", label: "SQLite" },
  { value: "oracle", label: "Oracle" },
  { value: "redis", label: "Redis" },
  { value: "mongodb", label: "MongoDB" },
  { value: "other", label: "Other" },
];

const ENCRYPTION_OPTIONS: ItemFieldOption[] = [
  { value: "ssl_tls", label: "SSL/TLS" },
  { value: "starttls", label: "STARTTLS" },
  { value: "none", label: "None (небезопасно)" },
];

const WIFI_SECURITY: ItemFieldOption[] = [
  { value: "wpa2_personal", label: "WPA2-Personal" },
  { value: "wpa3_personal", label: "WPA3-Personal" },
  { value: "wpa2_wpa3", label: "WPA2/WPA3" },
  { value: "wpa_personal", label: "WPA-Personal" },
  { value: "open", label: "Open" },
  { value: "other", label: "Other" },
];

const WALLET_TYPES: ItemFieldOption[] = [
  { value: "seed_phrase", label: "Seed Phrase" },
  { value: "private_key", label: "Private Key" },
  { value: "keystore", label: "Keystore" },
  { value: "hardware", label: "Hardware Wallet" },
  { value: "watch_only", label: "Watch Only" },
  { value: "other", label: "Other" },
];

const CLOUD_PROVIDERS: ItemFieldOption[] = [
  { value: "aws", label: "AWS" },
  { value: "gcp", label: "Google Cloud" },
  { value: "azure", label: "Microsoft Azure" },
  { value: "cloudflare", label: "Cloudflare" },
  { value: "yandex", label: "Yandex Cloud" },
  { value: "other", label: "Other" },
];

const DOCUMENT_TYPES: ItemFieldOption[] = [
  { value: "passport", label: "Паспорт" },
  { value: "id_card", label: "ID Card" },
  { value: "driver_license", label: "Водительское удостоверение" },
  { value: "residence_permit", label: "ВНЖ" },
  { value: "pass", label: "Пропуск" },
  { value: "other", label: "Другой документ" },
];

const CARD_NETWORKS: ItemFieldOption[] = [
  { value: "unspecified", label: "Не указана" },
  { value: "visa", label: "Visa" },
  { value: "mastercard", label: "Mastercard" },
  { value: "mir", label: "МИР" },
  { value: "amex", label: "American Express" },
  { value: "other", label: "Другая" },
];

const LICENSE_TYPES: ItemFieldOption[] = [
  { value: "unspecified", label: "Не указан" },
  { value: "perpetual", label: "Бессрочная" },
  { value: "subscription", label: "Подписка" },
  { value: "trial", label: "Пробная" },
  { value: "other", label: "Другая" },
];

const WIFI_BANDS: ItemFieldOption[] = [
  { value: "unspecified", label: "Не указан" },
  { value: "auto", label: "Авто" },
  { value: "2_4", label: "2.4 ГГц" },
  { value: "5", label: "5 ГГц" },
  { value: "6", label: "6 ГГц" },
];

const SSH_ALGORITHMS: ItemFieldOption[] = [
  { value: "ed25519", label: "OpenSSH Ed25519" },
  { value: "rsa", label: "OpenSSH RSA" },
  { value: "ecdsa", label: "OpenSSH ECDSA" },
  { value: "other", label: "Другой" },
];

const SSL_MODES: ItemFieldOption[] = [
  { value: "disable", label: "Disable" },
  { value: "prefer", label: "Prefer" },
  { value: "require", label: "Require" },
  { value: "verify-ca", label: "Verify CA" },
  { value: "verify-full", label: "Verify Full" },
];

const TOTP_ALGORITHMS: ItemFieldOption[] = [
  { value: "SHA1", label: "SHA1" },
  { value: "SHA256", label: "SHA256" },
  { value: "SHA512", label: "SHA512" },
];

const TOTP_DIGITS: ItemFieldOption[] = [
  { value: "6", label: "6 цифр" },
  { value: "8", label: "8 цифр" },
];

const TOTP_PERIODS: ItemFieldOption[] = [
  { value: "30", label: "30 секунд" },
  { value: "60", label: "60 секунд" },
];

const EMAIL_AUTH_METHODS: ItemFieldOption[] = [
  { value: "password", label: "Password" },
  { value: "app_password", label: "App Password" },
  { value: "oauth2", label: "OAuth2" },
  { value: "other", label: "Other" },
];

const isSshLike = (data: ItemTypeData) => ["ssh", "sftp"].includes(getString(data, "connectionType"));
const isServerPasswordVisible = (data: ItemTypeData) => {
  const connection = getString(data, "connectionType");
  return connection === "rdp" || connection === "web" || (isSshLike(data) && getString(data, "authMethod") === "password");
};

const isCloudProvider = (providers: string[]) => (data: ItemTypeData) => providers.includes(getString(data, "provider"));

const serverFields: ItemFieldDef[] = [
  {
    key: "connectionType",
    label: "Тип подключения",
    kind: "select",
    required: true,
    defaultValue: "ssh",
    options: CONNECTION_TYPES,
    section: "Подключение",
  },
  {
    key: "host",
    label: "IP-адрес или Hostname",
    kind: "text",
    placeholder: "203.0.113.10 или server.example.com",
    showWhen: when("connectionType", ["ssh", "sftp", "rdp"]),
    required: requiredWhen("connectionType", ["ssh", "sftp", "rdp"]),
    maxLength: 255,
  },
  {
    key: "url",
    label: "URL панели",
    kind: "url",
    placeholder: "https://panel.example.com",
    showWhen: when("connectionType", "web"),
    required: requiredWhen("connectionType", "web"),
    openUrl: true,
  },
  {
    key: "port",
    label: "Порт",
    kind: "number",
    placeholder: "22",
    defaultValue: "22",
    min: 1,
    max: 65535,
    integer: true,
    showWhen: when("connectionType", ["ssh", "sftp", "rdp"]),
    required: requiredWhen("connectionType", ["ssh", "sftp", "rdp"]),
  },
  {
    key: "username",
    label: "Имя пользователя",
    kind: "text",
    placeholder: "root",
    showWhen: when("connectionType", ["ssh", "sftp", "rdp", "web"]),
    required: requiredWhen("connectionType", ["ssh", "sftp", "rdp", "web"]),
    maxLength: 255,
  },
  {
    key: "authMethod",
    label: "Метод авторизации",
    kind: "select",
    defaultValue: "password",
    options: SERVER_AUTH_METHODS,
    showWhen: isSshLike,
    required: isSshLike,
  },
  {
    key: "password",
    label: "Пароль",
    kind: "password",
    showWhen: isServerPasswordVisible,
    required: isServerPasswordVisible,
    maxLength: 4000,
  },
  {
    key: "sshKeyId",
    label: "SSH-ключ",
    kind: "ssh_key_ref",
    hint: "Выберите существующую запись типа «SSH-ключ»",
    showWhen: (data) => isSshLike(data) && getString(data, "authMethod") === "ssh_key",
    required: (data) => isSshLike(data) && getString(data, "authMethod") === "ssh_key",
  },
  {
    key: "sshCertificate",
    label: "SSH-сертификат",
    kind: "textarea",
    rows: 4,
    maxLength: 50000,
    showWhen: (data) => getString(data, "connectionType") === "ssh" && getString(data, "authMethod") === "ssh_certificate",
    required: (data) => getString(data, "connectionType") === "ssh" && getString(data, "authMethod") === "ssh_certificate",
  },
  {
    key: "hostKeyFingerprint",
    label: "Host Key Fingerprint",
    kind: "text",
    placeholder: "SHA256:…",
    hint: "Отпечаток публичного ключа сервера, а не пользовательского ключа",
    showWhen: when("connectionType", "ssh"),
    maxLength: 255,
  },
  {
    key: "hostKeyVerified",
    label: "Проверка Host Key",
    kind: "select",
    defaultValue: "unverified",
    options: [
      { value: "unverified", label: "Не проверен" },
      { value: "verified", label: "Проверен пользователем" },
    ],
    hint: "Отмечайте «Проверен» только после сравнения с доверенным источником",
    showWhen: when("connectionType", "ssh"),
  },
  {
    key: "proxyJump",
    label: "ProxyJump / Bastion Host",
    kind: "text",
    placeholder: "bastion.example.com",
    showWhen: isSshLike,
    maxLength: 255,
  },
  {
    key: "startDirectory",
    label: "Начальная директория",
    kind: "text",
    placeholder: "/var/www",
    showWhen: when("connectionType", "sftp"),
    maxLength: 500,
  },
  {
    key: "domain",
    label: "Domain",
    kind: "text",
    placeholder: "CORP",
    showWhen: when("connectionType", "rdp"),
    maxLength: 255,
  },
  {
    key: "gateway",
    label: "Gateway / RD Gateway",
    kind: "text",
    placeholder: "rdgw.example.com",
    showWhen: when("connectionType", "rdp"),
    maxLength: 255,
  },
  {
    key: "email",
    label: "Email",
    kind: "email",
    showWhen: when("connectionType", "web"),
  },
  {
    key: "additionalToken",
    label: "Дополнительный токен",
    kind: "password",
    showWhen: when("connectionType", "web"),
    maxLength: 4000,
  },
  {
    key: "twoFactorInfo",
    label: "2FA-информация",
    kind: "text",
    showWhen: when("connectionType", "web"),
    maxLength: 500,
  },
  {
    key: "extraOptions",
    label: "Дополнительные параметры подключения",
    kind: "textarea",
    rows: 2,
    maxLength: 4000,
  },
];

export const ITEM_TYPE_DEFS: Record<ItemType, ItemTypeDef> = {
  login: {
    type: "login",
    label: "Вход — сайт",
    shortLabel: "Вход",
    description: "Логин, пароль и дополнительные данные для сайта или веб-сервиса",
    group: "credentials",
    icon: "globe",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "url", label: "URL сайта", kind: "url", placeholder: "https://example.com", openUrl: true, maxLength: 600 },
      { key: "username", label: "Логин", kind: "text", placeholder: "username или email", maxLength: 300 },
      { key: "email", label: "Email", kind: "email", placeholder: "mail@example.com" },
      { key: "password", label: "Пароль", kind: "password", generatePassword: true, maxLength: 4000 },
      { key: "phone", label: "Телефон", kind: "tel", placeholder: "+7 900 000-00-00", maxLength: 80 },
      { key: "totpSecret", label: "Секрет TOTP", kind: "password", hint: "Base32, необязательно", maxLength: 512 },
      { key: "recoveryCodes", label: "Коды восстановления", kind: "textarea", secret: true, rows: 3, hint: "По одному коду на строку, необязательно", maxLength: 10000 },
    ],
  },
  password: {
    type: "password",
    label: "Пароль",
    shortLabel: "Пароль",
    description: "Отдельный пароль без привязки к конкретному сайту",
    group: "credentials",
    icon: "key-round",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "username", label: "Логин", kind: "text", maxLength: 300 },
      { key: "password", label: "Пароль", kind: "password", required: true, generatePassword: true, maxLength: 4000 },
      { key: "url", label: "Связанный сайт или URL", kind: "url", placeholder: "https://example.com", openUrl: true, maxLength: 600 },
      { key: "email", label: "Email", kind: "email" },
    ],
  },
  api_key: {
    type: "api_key",
    label: "API-ключ / токен",
    shortLabel: "API-ключ",
    description: "API-ключи, токены и учётные данные для интеграций",
    group: "credentials",
    icon: "key",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "provider", label: "Провайдер", kind: "text", placeholder: "GitHub, Stripe, внутренний сервис", maxLength: 200 },
      { key: "keyName", label: "Имя ключа", kind: "text", placeholder: "Production deploy key", showWhen: when("authMethod", ["api_key", "custom_header", "hmac"]), maxLength: 200 },
      { key: "endpoint", label: "URL API или базовый адрес", kind: "url", placeholder: "https://api.example.com", openUrl: true, maxLength: 600 },
      { key: "authMethod", label: "Тип авторизации", kind: "select", required: true, defaultValue: "api_key", options: AUTH_METHODS },
      { key: "apiKey", label: "API Key", kind: "password", showWhen: when("authMethod", "api_key"), required: requiredWhen("authMethod", "api_key"), maxLength: 20000 },
      { key: "headerName", label: "Header Name", kind: "text", defaultValue: "X-API-Key", placeholder: "X-API-Key", showWhen: when("authMethod", "api_key"), required: requiredWhen("authMethod", "api_key"), maxLength: 200 },
      { key: "tokenPrefix", label: "Token Prefix", kind: "text", placeholder: "Bearer", showWhen: when("authMethod", ["api_key", "custom_header"]), maxLength: 100 },
      { key: "bearerToken", label: "Bearer Token", kind: "password", showWhen: when("authMethod", "bearer"), required: requiredWhen("authMethod", "bearer"), maxLength: 20000 },
      { key: "oauthClientId", label: "OAuth Client ID", kind: "text", showWhen: when("authMethod", "oauth_client_credentials"), required: requiredWhen("authMethod", "oauth_client_credentials"), maxLength: 500 },
      { key: "oauthClientSecret", label: "OAuth Client Secret", kind: "password", showWhen: when("authMethod", "oauth_client_credentials"), required: requiredWhen("authMethod", "oauth_client_credentials"), maxLength: 20000 },
      { key: "basicUsername", label: "Basic Username", kind: "text", showWhen: when("authMethod", "basic"), required: requiredWhen("authMethod", "basic"), maxLength: 300 },
      { key: "basicPassword", label: "Basic Password", kind: "password", showWhen: when("authMethod", "basic"), required: requiredWhen("authMethod", "basic"), maxLength: 4000 },
      { key: "hmacSecret", label: "HMAC Secret", kind: "password", showWhen: when("authMethod", "hmac"), required: requiredWhen("authMethod", "hmac"), maxLength: 20000 },
      { key: "customHeaderName", label: "Имя пользовательского заголовка", kind: "text", placeholder: "X-Custom-Auth", showWhen: when("authMethod", "custom_header"), required: requiredWhen("authMethod", "custom_header"), maxLength: 200 },
      { key: "customHeaderValue", label: "Значение заголовка", kind: "password", showWhen: when("authMethod", "custom_header"), required: requiredWhen("authMethod", "custom_header"), maxLength: 20000 },
      { key: "scopes", label: "Scopes / разрешения", kind: "text", placeholder: "read:user repo", maxLength: 1000 },
      { key: "createdAt", label: "Дата создания", kind: "date" },
      { key: "expiresAt", label: "Дата истечения", kind: "date" },
    ],
  },
  server: {
    type: "server",
    label: "Сервер / подключение",
    shortLabel: "Сервер",
    description: "SSH, SFTP, RDP и веб-панели серверов и удалённых машин",
    group: "infrastructure",
    icon: "server",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: serverFields,
  },
  ssh_key: {
    type: "ssh_key",
    label: "SSH-ключ",
    shortLabel: "SSH-ключ",
    description: "Приватный и публичный SSH-ключ, passphrase и fingerprint",
    group: "infrastructure",
    icon: "terminal",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "algorithm", label: "Алгоритм", kind: "select", required: true, defaultValue: "ed25519", options: SSH_ALGORITHMS },
      { key: "privateKey", label: "Приватный ключ", kind: "textarea", secret: true, rows: 6, placeholder: "-----BEGIN OPENSSH PRIVATE KEY-----", maxLength: 100000, hint: "Переносы строк сохраняются без изменений" },
      { key: "publicKey", label: "Публичный ключ", kind: "textarea", rows: 3, placeholder: "ssh-ed25519 AAAA…", maxLength: 20000 },
      { key: "passphrase", label: "Passphrase", kind: "password", maxLength: 4000 },
      { key: "fingerprint", label: "Fingerprint", kind: "text", placeholder: "SHA256:…", hint: "Можно вставить вывод ssh-keygen -lf", maxLength: 255 },
      { key: "comment", label: "Комментарий", kind: "text", maxLength: 300 },
      { key: "createdAt", label: "Дата создания", kind: "date" },
    ],
  },
  database: {
    type: "database",
    label: "База данных",
    shortLabel: "База данных",
    description: "Учётные данные СУБД и connection strings",
    group: "infrastructure",
    icon: "database",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "dbType", label: "Тип базы данных", kind: "select", required: true, defaultValue: "postgres", options: DB_TYPES },
      { key: "host", label: "Hostname / IP", kind: "text", placeholder: "db.example.com", showWhen: (data) => getString(data, "dbType") !== "sqlite", required: (data) => getString(data, "dbType") !== "sqlite", maxLength: 255 },
      { key: "port", label: "Порт", kind: "number", defaultValue: "5432", min: 1, max: 65535, integer: true, showWhen: (data) => getString(data, "dbType") !== "sqlite", required: (data) => getString(data, "dbType") !== "sqlite" },
      { key: "database", label: "Имя базы данных", kind: "text", maxLength: 255 },
      { key: "schema", label: "Schema", kind: "text", maxLength: 255 },
      { key: "username", label: "Username", kind: "text", maxLength: 300 },
      { key: "password", label: "Password", kind: "password", maxLength: 4000 },
      { key: "connectionString", label: "Connection String", kind: "textarea", secret: true, rows: 2, maxLength: 20000 },
      { key: "sslMode", label: "SSL / TLS Mode", kind: "select", defaultValue: "prefer", options: SSL_MODES },
      { key: "roleName", label: "Имя пользователя роли", kind: "text", maxLength: 300 },
      { key: "extraOptions", label: "Дополнительные параметры подключения", kind: "textarea", rows: 2, maxLength: 4000 },
    ],
  },
  email: {
    type: "email",
    label: "Почтовый аккаунт",
    shortLabel: "Почта",
    description: "Параметры почтового ящика, IMAP и SMTP",
    group: "other",
    icon: "mail",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "emailAddress", label: "Email Address", kind: "email", required: true, placeholder: "user@example.com" },
      { key: "username", label: "Username", kind: "text", maxLength: 300 },
      { key: "provider", label: "Provider", kind: "text", maxLength: 200 },
      { key: "password", label: "Password / App Password", kind: "password", maxLength: 4000 },
      { key: "authMethod", label: "Authentication Method", kind: "select", defaultValue: "password", options: EMAIL_AUTH_METHODS },
      { key: "imapHost", label: "IMAP Host", kind: "text", required: true, placeholder: "imap.example.com", maxLength: 255 },
      { key: "imapPort", label: "IMAP Port", kind: "number", required: true, defaultValue: "993", min: 1, max: 65535, integer: true },
      { key: "imapEncryption", label: "IMAP Encryption", kind: "select", required: true, defaultValue: "ssl_tls", options: ENCRYPTION_OPTIONS, warning: (data) => (getString(data, "imapEncryption") === "none" ? "IMAP без шифрования передаёт пароль открыто. Используйте только для доверенной локальной сети." : null) },
      { key: "smtpHost", label: "SMTP Host", kind: "text", required: true, placeholder: "smtp.example.com", maxLength: 255 },
      { key: "smtpPort", label: "SMTP Port", kind: "number", required: true, defaultValue: "587", min: 1, max: 65535, integer: true },
      { key: "smtpEncryption", label: "SMTP Encryption", kind: "select", required: true, defaultValue: "starttls", options: ENCRYPTION_OPTIONS, warning: (data) => (getString(data, "smtpEncryption") === "none" ? "SMTP без шифрования передаёт пароль открыто. Используйте только для доверенной локальной сети." : null) },
      { key: "extraData", label: "Дополнительные данные", kind: "textarea", rows: 2, maxLength: 4000 },
    ],
  },
  wifi: {
    type: "wifi",
    label: "Wi-Fi / роутер",
    shortLabel: "Wi-Fi",
    description: "Параметры беспроводной сети и административной панели роутера",
    group: "other",
    icon: "wifi",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "ssid", label: "Название сети (SSID)", kind: "text", required: true, maxLength: 255 },
      { key: "security", label: "Тип безопасности", kind: "select", required: true, defaultValue: "wpa2_personal", options: WIFI_SECURITY },
      { key: "wifiPassword", label: "Wi-Fi Password", kind: "password", required: (data) => getString(data, "security") !== "open", maxLength: 4000 },
      { key: "routerIp", label: "IP-адрес роутера", kind: "text", placeholder: "192.168.1.1", maxLength: 255 },
      { key: "routerUrl", label: "URL административной панели", kind: "url", placeholder: "http://192.168.1.1", openUrl: true, maxLength: 600 },
      { key: "adminUsername", label: "Admin Username", kind: "text", maxLength: 300 },
      { key: "adminPassword", label: "Admin Password", kind: "password", maxLength: 4000 },
      { key: "band", label: "Частота / диапазон", kind: "select", defaultValue: "unspecified", options: WIFI_BANDS },
      { key: "extraOptions", label: "Дополнительные параметры", kind: "textarea", rows: 2, maxLength: 4000 },
    ],
  },
  secure_note: {
    type: "secure_note",
    label: "Защищённая заметка",
    shortLabel: "Заметка",
    description: "Конфиденциальный текст или Markdown",
    group: "personal",
    icon: "file-text",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "content", label: "Содержание", kind: "textarea", required: true, rows: 10, maxLength: 100000, hint: "Многострочный текст и Markdown" },
    ],
  },
  totp: {
    type: "totp",
    label: "Аутентификатор / TOTP",
    shortLabel: "TOTP",
    description: "Секреты для двухфакторной аутентификации",
    group: "credentials",
    icon: "shield-check",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "issuer", label: "Issuer", kind: "text", placeholder: "GitHub", maxLength: 200 },
      { key: "accountName", label: "Account Name", kind: "text", placeholder: "user@example.com", maxLength: 300 },
      { key: "secret", label: "TOTP Secret (Base32)", kind: "password", required: true, maxLength: 512 },
      { key: "algorithm", label: "Algorithm", kind: "select", required: true, defaultValue: "SHA1", options: TOTP_ALGORITHMS },
      { key: "digits", label: "Digits", kind: "select", required: true, defaultValue: "6", options: TOTP_DIGITS },
      { key: "period", label: "Period", kind: "select", required: true, defaultValue: "30", options: TOTP_PERIODS },
    ],
  },
  recovery_codes: {
    type: "recovery_codes",
    label: "Коды восстановления",
    shortLabel: "Коды",
    description: "Резервные коды сервисов со статусом использования",
    group: "credentials",
    icon: "list-checks",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "account", label: "Account / Email", kind: "text", maxLength: 300 },
      { key: "codes", label: "Recovery codes", kind: "recovery_codes", required: true },
    ],
  },
  card: {
    type: "card",
    label: "Банковская / платёжная карта",
    shortLabel: "Карта",
    description: "Данные платёжной карты без хранения CVV/CVC",
    group: "personal",
    icon: "credit-card",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "cardholderName", label: "Имя владельца", kind: "text", required: true, maxLength: 200 },
      { key: "cardNumber", label: "Номер карты", kind: "password", required: true, maxLength: 32, hint: "CVV/CVC не сохраняется" },
      { key: "expiryDate", label: "Срок действия", kind: "text", required: true, placeholder: "MM/YY", maxLength: 7 },
      { key: "bank", label: "Банк / эмитент", kind: "text", maxLength: 200 },
      { key: "network", label: "Платёжная система", kind: "select", defaultValue: "unspecified", options: CARD_NETWORKS },
      { key: "billingAddress", label: "Billing Address", kind: "textarea", rows: 2, maxLength: 1000 },
      { key: "pin", label: "PIN", kind: "password", maxLength: 12, hint: "Необязательно" },
    ],
  },
  identity: {
    type: "identity",
    label: "Личные данные / документ",
    shortLabel: "Документ",
    description: "Персональные данные и сведения о документах",
    group: "personal",
    icon: "id-card",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "documentType", label: "Тип документа", kind: "select", required: true, defaultValue: "passport", options: DOCUMENT_TYPES },
      { key: "lastName", label: "Фамилия", kind: "text", required: true, maxLength: 200 },
      { key: "firstName", label: "Имя", kind: "text", required: true, maxLength: 200 },
      { key: "middleName", label: "Отчество", kind: "text", maxLength: 200 },
      { key: "birthDate", label: "Дата рождения", kind: "date" },
      { key: "documentNumber", label: "Номер документа", kind: "text", maxLength: 200 },
      { key: "issuedBy", label: "Кем выдан", kind: "text", maxLength: 500 },
      { key: "issueDate", label: "Дата выдачи", kind: "date" },
      { key: "expiryDate", label: "Дата окончания действия", kind: "date" },
      { key: "citizenship", label: "Гражданство", kind: "text", maxLength: 200 },
      { key: "address", label: "Адрес", kind: "textarea", rows: 2, maxLength: 1000 },
      { key: "email", label: "Email", kind: "email" },
      { key: "phone", label: "Телефон", kind: "tel", maxLength: 80 },
      { key: "extraData", label: "Дополнительные данные", kind: "textarea", rows: 2, maxLength: 4000 },
    ],
  },
  license: {
    type: "license",
    label: "Лицензия ПО",
    shortLabel: "Лицензия",
    description: "Лицензии и ключи активации программ",
    group: "other",
    icon: "badge-check",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "productName", label: "Название продукта", kind: "text", required: true, maxLength: 300 },
      { key: "publisher", label: "Разработчик / издатель", kind: "text", maxLength: 300 },
      { key: "licenseKey", label: "License Key", kind: "password", required: true, maxLength: 20000 },
      { key: "registeredEmail", label: "Registered Email", kind: "email" },
      { key: "version", label: "Версия", kind: "text", maxLength: 100 },
      { key: "licenseType", label: "Тип лицензии", kind: "select", defaultValue: "unspecified", options: LICENSE_TYPES },
      { key: "purchaseDate", label: "Дата покупки", kind: "date" },
      { key: "expiryDate", label: "Дата окончания", kind: "date" },
      { key: "downloadUrl", label: "URL загрузки", kind: "url", openUrl: true, maxLength: 600 },
      { key: "accountUrl", label: "Ссылка на личный кабинет", kind: "url", openUrl: true, maxLength: 600 },
    ],
  },
  crypto_wallet: {
    type: "crypto_wallet",
    label: "Криптокошелёк",
    shortLabel: "Кошелёк",
    description: "Сведения о криптовалютном кошельке без обращения к блокчейн-сервисам",
    group: "other",
    icon: "wallet",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "network", label: "Сеть / Blockchain", kind: "text", required: true, placeholder: "Bitcoin, Ethereum", maxLength: 200 },
      { key: "walletType", label: "Тип кошелька", kind: "select", required: true, defaultValue: "seed_phrase", options: WALLET_TYPES },
      { key: "publicAddress", label: "Public Address", kind: "text", showWhen: when("walletType", ["seed_phrase", "private_key", "keystore", "hardware", "watch_only", "other"]), required: requiredWhen("walletType", ["hardware", "watch_only"]), maxLength: 500 },
      { key: "seedPhrase", label: "Seed Phrase", kind: "textarea", secret: true, rows: 3, maxLength: 10000, showWhen: when("walletType", "seed_phrase"), required: requiredWhen("walletType", "seed_phrase") },
      { key: "privateKey", label: "Private Key", kind: "textarea", secret: true, rows: 3, maxLength: 20000, showWhen: when("walletType", "private_key"), required: requiredWhen("walletType", "private_key") },
      { key: "walletPassword", label: "Wallet Password", kind: "password", maxLength: 4000, showWhen: when("walletType", ["seed_phrase", "private_key", "keystore", "other"]) },
      { key: "passphrase", label: "Passphrase", kind: "password", maxLength: 4000, showWhen: when("walletType", "seed_phrase") },
      { key: "derivationPath", label: "Derivation Path", kind: "text", placeholder: "m/44'/0'/0'/0/0", maxLength: 255, showWhen: when("walletType", ["seed_phrase", "hardware"]) },
      { key: "keystorePassword", label: "Keystore Password", kind: "password", maxLength: 4000, showWhen: when("walletType", "keystore"), required: requiredWhen("walletType", "keystore") },
    ],
  },
  cloud: {
    type: "cloud",
    label: "Облачные учётные данные",
    shortLabel: "Облако",
    description: "Ключи облачных платформ и сервисных аккаунтов",
    group: "infrastructure",
    icon: "cloud",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "provider", label: "Provider", kind: "select", required: true, defaultValue: "aws", options: CLOUD_PROVIDERS },
      { key: "accountId", label: "Account ID", kind: "text", showWhen: isCloudProvider(["aws", "cloudflare", "yandex", "other"]), required: isCloudProvider(["cloudflare", "yandex"]), maxLength: 300 },
      { key: "projectId", label: "Project ID", kind: "text", showWhen: isCloudProvider(["gcp", "other"]), required: isCloudProvider(["gcp"]), maxLength: 300 },
      { key: "tenantId", label: "Tenant ID", kind: "text", showWhen: isCloudProvider(["azure", "other"]), required: isCloudProvider(["azure"]), maxLength: 300 },
      { key: "region", label: "Region", kind: "text", showWhen: isCloudProvider(["aws", "gcp", "azure", "yandex", "other"]), maxLength: 200 },
      { key: "accessKeyId", label: "Access Key ID", kind: "text", showWhen: isCloudProvider(["aws", "cloudflare", "yandex", "other"]), required: isCloudProvider(["aws", "cloudflare", "yandex"]), maxLength: 500 },
      { key: "secretAccessKey", label: "Secret Access Key", kind: "password", showWhen: isCloudProvider(["aws", "cloudflare", "yandex", "other"]), required: isCloudProvider(["aws", "cloudflare", "yandex"]), maxLength: 20000 },
      { key: "sessionToken", label: "Session Token", kind: "password", showWhen: isCloudProvider(["aws", "other"]), maxLength: 50000 },
      { key: "clientId", label: "Client ID", kind: "text", showWhen: isCloudProvider(["gcp", "azure", "other"]), required: isCloudProvider(["gcp", "azure"]), maxLength: 500 },
      { key: "clientSecret", label: "Client Secret", kind: "password", showWhen: isCloudProvider(["gcp", "azure", "other"]), required: isCloudProvider(["gcp", "azure"]), maxLength: 20000 },
      { key: "role", label: "Role / Service Account", kind: "text", maxLength: 500 },
      { key: "consoleUrl", label: "Console URL", kind: "url", openUrl: true, maxLength: 600 },
      { key: "expirationDate", label: "Expiration Date", kind: "date" },
    ],
  },
  config: {
    type: "config",
    label: "Конфигурация (старый тип)",
    shortLabel: "Конфиг",
    description: "Совместимость со старыми записями типа «Конфигурация»",
    group: "other",
    icon: "settings",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "url", label: "URL", kind: "url", openUrl: true, maxLength: 600 },
      { key: "username", label: "Логин", kind: "text", maxLength: 300 },
      { key: "password", label: "Пароль / секрет", kind: "password", maxLength: 20000 },
      { key: "email", label: "Email", kind: "email" },
      { key: "phone", label: "Телефон", kind: "tel", maxLength: 80 },
    ],
  },
  other: {
    type: "other",
    label: "Другое",
    shortLabel: "Другое",
    description: "Произвольная запись или старый тип «Другое»",
    group: "other",
    icon: "box",
    schemaVersion: ITEM_SCHEMA_VERSION,
    fields: [
      { key: "url", label: "URL", kind: "url", openUrl: true, maxLength: 600 },
      { key: "username", label: "Логин", kind: "text", maxLength: 300 },
      { key: "password", label: "Пароль / секрет", kind: "password", maxLength: 20000 },
      { key: "email", label: "Email", kind: "email" },
      { key: "phone", label: "Телефон", kind: "tel", maxLength: 80 },
    ],
  },
};

export const ITEM_TYPE_LIST: ItemTypeDef[] = Object.values(ITEM_TYPE_DEFS);

export function getItemTypeDef(type: string | undefined | null): ItemTypeDef {
  return (type && ITEM_TYPE_DEFS[type as ItemType]) || ITEM_TYPE_DEFS.other;
}

export function isKnownItemType(type: string): type is ItemType {
  return Boolean(ITEM_TYPE_DEFS[type as ItemType]);
}

export function getDefaultTypeData(type: ItemType): ItemTypeData {
  const data: ItemTypeData = {};
  for (const field of getItemTypeDef(type).fields) {
    if (field.kind === "recovery_codes") data[field.key] = [];
    else data[field.key] = field.defaultValue ?? "";
  }
  return data;
}

export function applyFieldChange(type: ItemType, data: ItemTypeData, key: string, value: ItemFieldValue): ItemTypeData {
  const next: ItemTypeData = { ...data, [key]: value };
  if (type === "server" && key === "connectionType" && typeof value === "string") {
    const portDefaults: Record<string, string> = { ssh: "22", sftp: "22", rdp: "3389", web: "", other: "" };
    const currentPort = getString(next, "port");
    if (!currentPort || Object.values(portDefaults).includes(currentPort)) next.port = portDefaults[value] ?? "";
    if (["ssh", "sftp"].includes(value) && !getString(next, "authMethod")) next.authMethod = "password";
  }
  if (type === "database" && key === "dbType" && typeof value === "string") {
    const portDefaults: Record<string, string> = {
      postgres: "5432",
      mysql: "3306",
      mariadb: "3306",
      mssql: "1433",
      sqlite: "",
      oracle: "1521",
      redis: "6379",
      mongodb: "27017",
      other: "",
    };
    const currentPort = getString(next, "port");
    if (!currentPort || Object.values(portDefaults).includes(currentPort)) next.port = portDefaults[value] ?? "";
  }
  for (const field of getItemTypeDef(type).fields) {
    if (field.kind === "recovery_codes") continue;
    if (isFieldVisible(field, next) && field.defaultValue && !getString(next, field.key)) {
      next[field.key] = field.defaultValue;
    }
  }
  return next;
}

export function normalizeCustomFields(raw: unknown): CustomField[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry, index) => {
      const rawType = typeof entry.type === "string" && CUSTOM_FIELD_TYPE_VALUES.has(entry.type as CustomFieldType)
        ? (entry.type as CustomFieldType)
        : entry.secret
          ? "secret"
          : "text";
      const secret = rawType === "secret" || Boolean(entry.secret);
      return {
        id: typeof entry.id === "string" && entry.id ? entry.id : crypto.randomUUID(),
        label: typeof entry.label === "string" ? entry.label.slice(0, 120) : "",
        value: typeof entry.value === "string" ? entry.value.slice(0, 20000) : entry.value == null ? "" : String(entry.value).slice(0, 20000),
        type: rawType,
        secret,
        order: typeof entry.order === "number" && Number.isFinite(entry.order) ? entry.order : index,
      };
    })
    .sort((a, b) => a.order - b.order)
    .map((field, index) => ({ ...field, order: index }));
}

function legacyCustomField(label: string, value: string, secret = false): CustomField {
  return {
    id: crypto.randomUUID(),
    label,
    value,
    type: secret ? "secret" : "text",
    secret,
    order: 0,
  };
}

/**
 * Приводит старую плоскую запись или уже новую v2-запись к VaultItemPayload.
 * Ни одно непустое старое поле не удаляется: несовместимые значения сохраняются
 * в дополнительных полях с понятной подписью.
 */
export function normalizeItemPayload(raw: unknown): VaultItemPayload {
  const input = (raw && typeof raw === "object" ? raw : {}) as LegacyVaultItemPayload;
  const customFields = normalizeCustomFields(input.customFields);

  if (input.schemaVersion === ITEM_SCHEMA_VERSION && isKnownItemType(String(input.type ?? "")) && input.typeSpecificData && typeof input.typeSpecificData === "object") {
    const type = input.type as ItemType;
    const data = getDefaultTypeData(type);
    for (const field of getItemTypeDef(type).fields) {
      const value = input.typeSpecificData[field.key];
      if (field.kind === "recovery_codes") {
        if (Array.isArray(value)) {
          data[field.key] = value
            .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
            .map((entry) => ({
              id: typeof entry.id === "string" && entry.id ? entry.id : crypto.randomUUID(),
              value: typeof entry.value === "string" ? entry.value : "",
              used: Boolean(entry.used),
              createdAt: typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString(),
            }));
        }
      } else if (typeof value === "string") {
        data[field.key] = value;
      }
    }
    return {
      schemaVersion: ITEM_SCHEMA_VERSION,
      type,
      title: typeof input.title === "string" ? input.title : "",
      description: typeof input.description === "string" ? input.description : "",
      typeSpecificData: data,
      customFields,
    };
  }

  const legacyType = typeof input.type === "string" && isKnownItemType(input.type) ? input.type : "other";
  const legacy = {
    url: typeof input.url === "string" ? input.url : "",
    username: typeof input.username === "string" ? input.username : "",
    password: typeof input.password === "string" ? input.password : "",
    email: typeof input.email === "string" ? input.email : "",
    phone: typeof input.phone === "string" ? input.phone : "",
  };
  const data = getDefaultTypeData(legacyType);
  const extra: CustomField[] = [];

  if (legacyType === "login") {
    data.url = legacy.url;
    data.username = legacy.username;
    data.password = legacy.password;
    data.email = legacy.email;
    data.phone = legacy.phone;
  } else if (legacyType === "password") {
    data.username = legacy.username;
    data.password = legacy.password;
    data.url = legacy.url;
    data.email = legacy.email;
    if (legacy.phone) extra.push(legacyCustomField("Телефон (из старой записи)", legacy.phone));
  } else if (legacyType === "api_key") {
    data.provider = "";
    data.keyName = legacy.username;
    data.endpoint = legacy.url;
    data.authMethod = legacy.password ? "api_key" : "other";
    data.apiKey = legacy.password;
    if (legacy.email) extra.push(legacyCustomField("Email (из старой записи)", legacy.email));
    if (legacy.phone) extra.push(legacyCustomField("Телефон (из старой записи)", legacy.phone));
  } else if (legacyType === "ssh_key") {
    const looksLikePublic = /^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-|sk-ssh-)/.test(legacy.password.trim());
    data.algorithm = legacy.password.includes("RSA") ? "rsa" : legacy.password.includes("EC") ? "ecdsa" : legacy.password.includes("OPENSSH") || legacy.password.includes("ed25519") ? "ed25519" : "other";
    if (looksLikePublic) data.publicKey = legacy.password;
    else data.privateKey = legacy.password;
    data.comment = legacy.username;
    if (legacy.url) extra.push(legacyCustomField("URL (из старой записи)", legacy.url));
    if (legacy.email) extra.push(legacyCustomField("Email (из старой записи)", legacy.email));
    if (legacy.phone) extra.push(legacyCustomField("Телефон (из старой записи)", legacy.phone));
  } else {
    data.url = legacy.url;
    data.username = legacy.username;
    data.password = legacy.password;
    data.email = legacy.email;
    data.phone = legacy.phone;
  }

  const knownKeys = new Set([
    "schemaVersion",
    "type",
    "title",
    "url",
    "username",
    "password",
    "email",
    "phone",
    "description",
    "customFields",
    "typeSpecificData",
  ]);
  for (const [key, value] of Object.entries(input)) {
    if (knownKeys.has(key) || value == null || value === "") continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      extra.push(legacyCustomField(key, String(value)));
    }
  }

  const mergedCustom = [...customFields, ...extra].map((field, index) => ({ ...field, order: index }));
  return {
    schemaVersion: ITEM_SCHEMA_VERSION,
    type: legacyType,
    title: typeof input.title === "string" ? input.title : "",
    description: typeof input.description === "string" ? input.description : "",
    typeSpecificData: data,
    customFields: mergedCustom,
  };
}

export function serializeItemPayload(input: {
  type: ItemType;
  title: string;
  description: string;
  data: ItemTypeData;
  customFields: CustomField[];
}): VaultItemPayload {
  const def = getItemTypeDef(input.type);
  const data: ItemTypeData = {};
  for (const field of def.fields) {
    if (!isFieldVisible(field, input.data)) continue;
    if (field.kind === "recovery_codes") {
      data[field.key] = getRecoveryCodes(input.data, field.key).map((code) => ({
        id: code.id || crypto.randomUUID(),
        value: code.value,
        used: Boolean(code.used),
        createdAt: code.createdAt || new Date().toISOString(),
      }));
    } else {
      data[field.key] = getString(input.data, field.key);
    }
  }
  return {
    schemaVersion: ITEM_SCHEMA_VERSION,
    type: input.type,
    title: input.title.trim(),
    description: input.description,
    typeSpecificData: data,
    customFields: input.customFields
      .map((field, index) => ({
        id: field.id || crypto.randomUUID(),
        label: field.label.trim(),
        value: field.value,
        type: field.type,
        secret: field.secret || field.type === "secret",
        order: index,
      }))
      .filter((field) => field.label.length > 0 || field.value.length > 0),
  };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isValidFingerprint(value: string): boolean {
  return /^(SHA256:[A-Za-z0-9+/=]+|MD5:([0-9a-f]{2}:){15}[0-9a-f]{2})$/i.test(value.trim());
}

function isValidBase32(value: string): boolean {
  const compact = value.replace(/[\s-]+/g, "");
  return compact.length >= 8 && /^[A-Z2-7]+=*$/i.test(compact);
}

function isValidCardNumber(value: string): boolean {
  const digits = value.replace(/[\s-]+/g, "");
  return /^\d{12,19}$/.test(digits);
}

function isValidExpiry(value: string): boolean {
  const match = /^(0[1-9]|1[0-2])\/(\d{2}|\d{4})$/.exec(value.trim());
  return Boolean(match);
}

function validateCustomFieldValue(type: CustomFieldType, value: string): string | null {
  if (!value) return null;
  if (type === "number" && !/^-?\d+(\.\d+)?$/.test(value.trim())) return "Введите число";
  if (type === "url" && !isValidHttpUrl(value.trim())) return "Введите корректный URL с http:// или https://";
  if (type === "email" && !isValidEmail(value.trim())) return "Введите корректный email";
  if (type === "date" && !isValidDate(value.trim())) return "Введите дату в формате ГГГГ-ММ-ДД";
  if (type === "boolean" && value !== "true" && value !== "false") return "Выберите Да или Нет";
  return null;
}

export type ItemValidationErrors = Record<string, string>;

export function validateItemForm(input: {
  type: ItemType;
  title: string;
  description: string;
  data: ItemTypeData;
  customFields: CustomField[];
}): ItemValidationErrors {
  const errors: ItemValidationErrors = {};
  const title = input.title.trim();
  if (!title) errors.title = "Введите название";
  else if (title.length > 140) errors.title = "Слишком длинное название";
  if (input.description.length > 20000) errors.description = "Слишком длинное описание";

  if (input.customFields.length > 30) errors.customFields = "Не более 30 дополнительных полей";
  input.customFields.forEach((field, index) => {
    const label = field.label.trim();
    if (!label && field.value) errors[`customFields.${index}.label`] = "Укажите название поля";
    if (label.length > 120) errors[`customFields.${index}.label`] = "Слишком длинное название поля";
    if (field.value.length > 20000) errors[`customFields.${index}.value`] = "Слишком длинное значение";
    const valueError = validateCustomFieldValue(field.type, field.value);
    if (valueError) errors[`customFields.${index}.value`] = valueError;
  });

  const def = getItemTypeDef(input.type);
  for (const field of def.fields) {
    if (!isFieldVisible(field, input.data)) continue;
    if (field.kind === "recovery_codes") {
      const codes = getRecoveryCodes(input.data, field.key);
      if (isFieldRequired(field, input.data) && codes.filter((code) => code.value.trim()).length === 0) {
        errors[field.key] = "Добавьте хотя бы один код восстановления";
      }
      if (codes.length > 200) errors[field.key] = "Слишком много кодов восстановления";
      codes.forEach((code, index) => {
        if (!code.value.trim()) errors[`${field.key}.${index}`] = "Код не должен быть пустым";
        if (code.value.length > 4000) errors[`${field.key}.${index}`] = "Слишком длинный код";
      });
      continue;
    }
    const value = getString(input.data, field.key);
    const required = isFieldRequired(field, input.data);
    if (required && (field.secret ? value.length === 0 : value.trim().length === 0)) {
      errors[field.key] = `Заполните поле «${field.label}»`;
      continue;
    }
    if (!value) continue;
    if (field.maxLength && value.length > field.maxLength) {
      errors[field.key] = `Слишком длинное значение (максимум ${field.maxLength} символов)`;
      continue;
    }
    if (field.kind === "url" && !isValidHttpUrl(value.trim())) {
      errors[field.key] = "Введите корректный URL с http:// или https://";
    } else if (field.kind === "email" && !isValidEmail(value.trim())) {
      errors[field.key] = "Введите корректный email";
    } else if (field.kind === "date" && !isValidDate(value.trim())) {
      errors[field.key] = "Введите дату в формате ГГГГ-ММ-ДД";
    } else if (field.kind === "number") {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || (field.integer && !Number.isInteger(numeric))) {
        errors[field.key] = "Введите целое число";
      } else if ((field.min !== undefined && numeric < field.min) || (field.max !== undefined && numeric > field.max)) {
        errors[field.key] = `Допустимое значение: от ${field.min ?? 0} до ${field.max ?? "∞"}`;
      }
    } else if (field.kind === "select" && field.options && !field.options.some((option) => option.value === value)) {
      errors[field.key] = "Выберите значение из списка";
    }
  }

  if (input.type === "ssh_key") {
    const privateKey = getString(input.data, "privateKey");
    const publicKey = getString(input.data, "publicKey");
    if (!privateKey.trim() && !publicKey.trim()) {
      errors.privateKey = "Укажите приватный или публичный SSH-ключ";
    }
    if (privateKey.trim() && !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(privateKey)) {
      errors.privateKey = "Приватный ключ должен быть в формате OpenSSH/PEM";
    }
    if (publicKey.trim() && !/^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-|sk-ssh-)/.test(publicKey.trim())) {
      errors.publicKey = "Публичный ключ должен начинаться с ssh-ed25519, ssh-rsa или ecdsa-sha2-…";
    }
    const fingerprint = getString(input.data, "fingerprint");
    if (fingerprint.trim() && !isValidFingerprint(fingerprint)) {
      errors.fingerprint = "Укажите SHA256:… или MD5:…";
    }
  }

  if (input.type === "server") {
    const fingerprint = getString(input.data, "hostKeyFingerprint");
    if (fingerprint.trim() && !isValidFingerprint(fingerprint)) {
      errors.hostKeyFingerprint = "Укажите SHA256:… или MD5:…";
    }
  }

  if (input.type === "database") {
    const dbType = getString(input.data, "dbType");
    const connectionString = getString(input.data, "connectionString").trim();
    if (dbType === "sqlite" && !getString(input.data, "database").trim() && !connectionString) {
      errors.database = "Укажите путь к базе или Connection String";
    }
    if (connectionString && !/^[a-z][a-z0-9+.-]*:\/\//i.test(connectionString) && !/=/.test(connectionString) && !/^(\/|\.|[A-Za-z]:\\)/.test(connectionString)) {
      errors.connectionString = "Connection String должен содержать схему, параметры или путь";
    }
  }

  if (input.type === "totp") {
    const secret = getString(input.data, "secret");
    if (secret.trim() && !isValidBase32(secret)) {
      errors.secret = "TOTP Secret должен быть в формате Base32";
    }
  }

  if (input.type === "card") {
    const cardNumber = getString(input.data, "cardNumber");
    if (cardNumber.trim() && !isValidCardNumber(cardNumber)) {
      errors.cardNumber = "Номер карты должен содержать 12–19 цифр";
    }
    const expiry = getString(input.data, "expiryDate");
    if (expiry.trim() && !isValidExpiry(expiry)) {
      errors.expiryDate = "Укажите срок в формате ММ/ГГ";
    }
    const pin = getString(input.data, "pin");
    if (pin && !/^\d{3,8}$/.test(pin)) errors.pin = "PIN должен содержать 3–8 цифр";
  }

  if (input.type === "crypto_wallet") {
    const walletType = getString(input.data, "walletType");
    if (walletType === "other") {
      const hasAny = ["publicAddress", "seedPhrase", "privateKey", "walletPassword", "keystorePassword"].some((key) => getString(input.data, key).trim());
      if (!hasAny) errors.publicAddress = "Укажите адрес, ключ или пароль кошелька";
    }
  }

  if (input.type === "cloud") {
    const provider = getString(input.data, "provider");
    const pairs: Array<[string, string]> = [
      ["accessKeyId", "secretAccessKey"],
      ["clientId", "clientSecret"],
    ];
    for (const [left, right] of pairs) {
      const leftValue = getString(input.data, left).trim();
      const rightValue = getString(input.data, right).trim();
      if (Boolean(leftValue) !== Boolean(rightValue)) {
        errors[rightValue ? left : right] = "Заполните оба поля пары ключей";
      }
    }
    if (provider === "other" && !["accessKeyId", "clientId", "role"].some((key) => getString(input.data, key).trim())) {
      errors.accessKeyId = "Укажите хотя бы один идентификатор или роль";
    }
  }

  return errors;
}

export function getItemUrl(payload: VaultItemPayload): string {
  const data = payload.typeSpecificData;
  switch (payload.type) {
    case "login":
    case "password":
    case "config":
    case "other":
      return getString(data, "url");
    case "api_key":
      return getString(data, "endpoint");
    case "server":
      return getString(data, "url");
    case "wifi":
      return getString(data, "routerUrl");
    case "license":
      return getString(data, "downloadUrl") || getString(data, "accountUrl");
    case "cloud":
      return getString(data, "consoleUrl");
    default:
      return "";
  }
}

export function getItemLogin(payload: VaultItemPayload): string {
  const data = payload.typeSpecificData;
  switch (payload.type) {
    case "login":
      return getString(data, "username") || getString(data, "email");
    case "password":
      return getString(data, "username") || getString(data, "email");
    case "api_key":
      return getString(data, "keyName") || getString(data, "provider");
    case "server":
      return getString(data, "username");
    case "database":
      return getString(data, "username");
    case "email":
      return getString(data, "emailAddress") || getString(data, "username");
    case "wifi":
      return getString(data, "adminUsername") || getString(data, "ssid");
    case "identity":
      return getString(data, "email") || getString(data, "phone");
    case "license":
      return getString(data, "registeredEmail");
    case "cloud":
      return getString(data, "accountId") || getString(data, "projectId") || getString(data, "clientId");
    case "config":
    case "other":
      return getString(data, "username") || getString(data, "email");
    default:
      return "";
  }
}

export function getItemSecret(payload: VaultItemPayload): string {
  const data = payload.typeSpecificData;
  switch (payload.type) {
    case "login":
    case "password":
    case "server":
    case "email":
    case "config":
    case "other":
      return getString(data, "password");
    case "api_key":
      return (
        getString(data, "apiKey") ||
        getString(data, "bearerToken") ||
        getString(data, "oauthClientSecret") ||
        getString(data, "basicPassword") ||
        getString(data, "hmacSecret") ||
        getString(data, "customHeaderValue")
      );
    case "ssh_key":
      return getString(data, "privateKey");
    case "database":
      return getString(data, "password") || getString(data, "connectionString");
    case "wifi":
      return getString(data, "wifiPassword") || getString(data, "adminPassword");
    case "totp":
      return getString(data, "secret");
    case "card":
      return getString(data, "cardNumber");
    case "identity":
      return getString(data, "documentNumber");
    case "license":
      return getString(data, "licenseKey");
    case "crypto_wallet":
      return getString(data, "seedPhrase") || getString(data, "privateKey") || getString(data, "keystorePassword");
    case "cloud":
      return getString(data, "secretAccessKey") || getString(data, "clientSecret") || getString(data, "sessionToken");
    default:
      return "";
  }
}

export function getItemSubtitle(payload: VaultItemPayload): string {
  const url = getItemUrl(payload);
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // ignore invalid URL and use another summary
    }
  }
  const login = getItemLogin(payload);
  if (login) return login;
  const data = payload.typeSpecificData;
  switch (payload.type) {
    case "server":
      return getString(data, "host") || getItemTypeDef(payload.type).shortLabel;
    case "database":
      return getString(data, "host") || getString(data, "database") || getItemTypeDef(payload.type).shortLabel;
    case "ssh_key":
      return getString(data, "fingerprint") || getString(data, "comment") || getItemTypeDef(payload.type).shortLabel;
    case "totp":
      return getString(data, "issuer") || getString(data, "accountName") || getItemTypeDef(payload.type).shortLabel;
    case "recovery_codes":
      return getString(data, "account") || `${getRecoveryCodes(data).length} кодов`;
    case "secure_note":
      return getString(data, "content").replace(/\s+/g, " ").trim().slice(0, 80) || getItemTypeDef(payload.type).shortLabel;
    case "card":
      return getString(data, "bank") || getItemTypeDef(payload.type).shortLabel;
    case "identity":
      return [getString(data, "lastName"), getString(data, "firstName")].filter(Boolean).join(" ") || getItemTypeDef(payload.type).shortLabel;
    case "license":
      return getString(data, "publisher") || getString(data, "productName") || getItemTypeDef(payload.type).shortLabel;
    case "crypto_wallet":
      return getString(data, "network") || getItemTypeDef(payload.type).shortLabel;
    case "cloud":
      return getString(data, "provider").toUpperCase() || getItemTypeDef(payload.type).shortLabel;
    default:
      return getItemTypeDef(payload.type).shortLabel;
  }
}

export function getItemSearchText(payload: VaultItemPayload): string {
  const def = getItemTypeDef(payload.type);
  const parts: string[] = [payload.title, payload.description, def.label, def.shortLabel];
  for (const field of def.fields) {
    if (field.secret || field.kind === "password" || field.kind === "recovery_codes" || field.kind === "ssh_key_ref") continue;
    const value = getString(payload.typeSpecificData, field.key);
    if (value) parts.push(value);
  }
  for (const field of payload.customFields) {
    if (field.secret || field.type === "secret") continue;
    if (field.label) parts.push(field.label);
    if (field.value) parts.push(field.value);
  }
  return parts.join(" ").toLowerCase();
}

export function getItemFieldDisplayValue(field: ItemFieldDef, data: ItemTypeData): string {
  if (field.kind === "recovery_codes") return "";
  const value = getString(data, field.key);
  if (field.kind === "select") {
    return field.options?.find((option) => option.value === value)?.label ?? value;
  }
  return value;
}

export function getItemFieldWarning(field: ItemFieldDef, data: ItemTypeData): string | null {
  return field.warning ? field.warning(data) : null;
}

export function isCustomFieldType(value: string): value is CustomFieldType {
  return CUSTOM_FIELD_TYPE_VALUES.has(value as CustomFieldType);
}

export function createEmptyCustomField(order: number): CustomField {
  return {
    id: crypto.randomUUID(),
    label: "",
    value: "",
    type: "text",
    secret: false,
    order,
  };
}

export function createRecoveryCode(value = ""): RecoveryCode {
  return {
    id: crypto.randomUUID(),
    value,
    used: false,
    createdAt: new Date().toISOString(),
  };
}

export function getItemTypeLabel(type: string | undefined | null): string {
  return getItemTypeDef(type).shortLabel;
}

export function getItemTypeIcon(type: string | undefined | null): ItemIconName {
  return getItemTypeDef(type).icon;
}
