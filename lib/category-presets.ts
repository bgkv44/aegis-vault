export type CategoryPreset = {
  name: string;
  icon: string;
  color: string;
  description: string;
};

export const CATEGORY_PRESETS: CategoryPreset[] = [
  { name: "Социальные сети", icon: "users", color: "#2563eb", description: "Профили в соцсетях и мессенджерах" },
  { name: "Электронная почта", icon: "mail", color: "#0891b2", description: "Почтовые аккаунты" },
  { name: "Серверы", icon: "server", color: "#475569", description: "VPS, SSH и панели серверов" },
  { name: "Хостинги", icon: "globe", color: "#7c3aed", description: "Домены, хостинг, CDN" },
  { name: "Банки и финансы", icon: "landmark", color: "#059669", description: "Банки, карты, платёжные сервисы" },
  { name: "Магазины", icon: "shopping-bag", color: "#ea580c", description: "Онлайн-магазины и маркетплейсы" },
  { name: "Работа", icon: "briefcase", color: "#0f5c46", description: "Рабочие аккаунты и сервисы" },
  { name: "Разработка", icon: "code", color: "#db2777", description: "Git, API-ключи, dev-сервисы" },
  { name: "Игры", icon: "gamepad-2", color: "#ca8a04", description: "Игровые аккаунты и лаунчеры" },
  { name: "Другое", icon: "folder", color: "#64748b", description: "Прочие записи" },
];

export const CATEGORY_ICON_OPTIONS = [
  "folder",
  "users",
  "mail",
  "server",
  "globe",
  "landmark",
  "shopping-bag",
  "briefcase",
  "code",
  "gamepad-2",
  "key",
  "shield",
  "cloud",
  "terminal",
  "credit-card",
  "message-circle",
  "music",
  "video",
  "book-open",
  "house",
  "star",
  "lock",
  "database",
  "wifi",
] as const;

export const CATEGORY_COLOR_OPTIONS = [
  "#0f5c46",
  "#2563eb",
  "#0891b2",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#059669",
  "#475569",
  "#64748b",
  "#1e293b",
] as const;
