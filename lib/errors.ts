export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export const Errors = {
  badRequest: (message = "Некорректный запрос") => new AppError(400, "BAD_REQUEST", message),
  validation: (message = "Проверьте введённые данные") => new AppError(400, "VALIDATION_ERROR", message),
  unauthorized: (message = "Требуется вход в аккаунт") => new AppError(401, "UNAUTHORIZED", message),
  forbidden: (message = "Доступ запрещён") => new AppError(403, "FORBIDDEN", message),
  csrf: () => new AppError(403, "CSRF_REJECTED", "Запрос отклонён проверкой Origin"),
  reauthRequired: () => new AppError(403, "REAUTH_REQUIRED", "Подтвердите действие паролем входа"),
  notFound: (message = "Не найдено") => new AppError(404, "NOT_FOUND", message),
  conflict: (message = "Конфликт данных") => new AppError(409, "CONFLICT", message),
  payloadTooLarge: () => new AppError(413, "PAYLOAD_TOO_LARGE", "Слишком большой запрос"),
  rateLimited: (retryAfter: number) =>
    new AppError(429, "RATE_LIMITED", "Слишком много попыток. Повторите позже.", retryAfter),
  serviceUnavailable: (message = "Сервис временно недоступен") =>
    new AppError(503, "SERVICE_UNAVAILABLE", message),
};
