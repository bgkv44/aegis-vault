export type AuditTone = "default" | "success" | "warning" | "destructive" | "secondary";

export const AUDIT_ACTIONS: Array<{ value: string; label: string }> = [
  { value: "auth.login", label: "Вход выполнен" },
  { value: "auth.login_failed", label: "Неудачный вход" },
  { value: "auth.login_locked", label: "Вход при временной блокировке" },
  { value: "auth.account_locked", label: "Аккаунт временно заблокирован" },
  { value: "auth.logout", label: "Выход из аккаунта" },
  { value: "auth.2fa.verified", label: "Подтверждён код 2FA" },
  { value: "auth.2fa.enabled", label: "2FA включена" },
  { value: "auth.2fa.disabled", label: "2FA отключена" },
  { value: "auth.password_changed", label: "Пароль входа изменён" },
  { value: "auth.password_reset_completed", label: "Пароль входа сброшен" },
  { value: "auth.passkey_added", label: "Passkey добавлен" },
  { value: "auth.passkey_removed", label: "Passkey удалён" },
  { value: "auth.session_revoked", label: "Сеанс завершён" },
  { value: "auth.other_sessions_revoked", label: "Завершены другие сеансы" },
  { value: "user.activated", label: "Аккаунт активирован" },
  { value: "vault.created", label: "Хранилище создано" },
  { value: "vault.master_password_changed", label: "Мастер-пароль изменён" },
  { value: "vault.recovery_key_changed", label: "Ключ восстановления изменён" },
  { value: "admin_recovery_initiated", label: "Администратор инициировал восстановление доступа" },
  { value: "recovery_user_notified", label: "Пользователь уведомлён о восстановлении" },
  { value: "recovery_confirmed", label: "Пользователь подтвердил восстановление" },
  { value: "recovery_completed", label: "Восстановление доступа завершено" },
  { value: "recovery_cancelled", label: "Восстановление отменено" },
  { value: "recovery_expired", label: "Срок заявки на восстановление истёк" },
  { value: "recovery_failed", label: "Ошибка восстановления доступа" },
  { value: "master_password_changed", label: "Мастер-пароль изменён" },
  { value: "vault_key_rewrapped", label: "Ключ хранилища перешифрован" },
  { value: "device.enrolled", label: "Доверенное устройство добавлено" },
  { value: "device.renamed", label: "Доверенное устройство переименовано" },
  { value: "device.disabled", label: "Автозапуск на устройстве отключён" },
  { value: "device.revoked", label: "Доверенное устройство отозвано" },
  { value: "device.auto_unlock_verified", label: "Устройство подтверждено для автозапуска" },
  { value: "device.verification_failed", label: "Ошибка проверки устройства" },
  { value: "admin.user_created", label: "Пользователь создан" },
  { value: "admin.user_blocked", label: "Пользователь заблокирован" },
  { value: "admin.user_unblocked", label: "Пользователь разблокирован" },
  { value: "admin.user_deleted", label: "Пользователь удалён" },
  { value: "admin.invitation_reissued", label: "Выдана новая ссылка активации" },
  { value: "admin.password_reset_issued", label: "Выдана ссылка сброса пароля" },
  { value: "admin.sessions_revoked", label: "Отозваны сеансы пользователя" },
  { value: "admin.session_revoked", label: "Администратор завершил сеанс" },
  { value: "admin.security_policy_updated", label: "Политика безопасности изменена" },
  { value: "admin.database_backup_downloaded", label: "Скачана резервная копия базы" },
  { value: "admin.update_requested", label: "Запрошено обновление системы" },
  { value: "system.admin_bootstrapped", label: "Создан главный администратор" },
];

const ACTION_MAP = new Map(AUDIT_ACTIONS.map((entry) => [entry.value, entry.label]));

export function auditLabel(action: string): string {
  return ACTION_MAP.get(action) ?? action;
}

export function auditTone(action: string): AuditTone {
  if (
    action === "auth.login_failed" ||
    action === "auth.login_locked" ||
    action === "auth.account_locked" ||
    action === "auth.audit_hook_failed" ||
    action === "auth.session_hook_failed"
  ) {
    return "destructive";
  }
  if (
    action.startsWith("admin.user_blocked") ||
    action === "admin.user_deleted" ||
    action === "admin.sessions_revoked" ||
    action === "admin.session_revoked" ||
    action === "recovery_cancelled" ||
    action === "recovery_expired" ||
    action === "recovery_failed" ||
    action === "device.disabled" ||
    action === "device.revoked" ||
    action === "device.verification_failed"
  ) {
    return "warning";
  }
  if (
    action === "auth.login" ||
    action === "auth.2fa.enabled" ||
    action === "user.activated" ||
    action === "admin.user_created" ||
    action === "admin.user_unblocked" ||
    action === "vault.created" ||
    action === "recovery_completed" ||
    action === "device.enrolled" ||
    action === "device.auto_unlock_verified"
  ) {
    return "success";
  }
  if (action.startsWith("admin.") || action.startsWith("vault.")) return "default";
  return "secondary";
}

export const SECURITY_EVENT_LABELS: Record<string, string> = {
  "auth.login_failed": "Неудачная попытка входа",
  "auth.login_locked": "Попытка входа при блокировке",
  "auth.account_locked": "Временная блокировка аккаунта",
  "admin.reauth_failed": "Неудачное подтверждение администратора",
  "recovery.reauth_failed": "Неудачное подтверждение пользователя для восстановления",
  "admin.user_blocked": "Блокировка пользователя",
  "admin.sessions_revoked": "Отзыв сессий пользователя",
  "auth.audit_hook_failed": "Сбой записи аудита",
  "auth.session_hook_failed": "Сбой обработчика сессии",
  "security.rate_limit": "Превышен лимит запросов",
};

export function eventLabel(type: string): string {
  return SECURITY_EVENT_LABELS[type] ?? type;
}

export function severityTone(severity: string): AuditTone {
  if (severity === "critical") return "destructive";
  if (severity === "warning") return "warning";
  return "secondary";
}
