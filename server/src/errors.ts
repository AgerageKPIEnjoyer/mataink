// Typed application errors. The error middleware turns them into HTTP responses; their messages are shown to users.
import type { ApiErrorCode } from '@mataink/shared'

export class AppError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  readonly fields: Record<string, string> | undefined

  constructor(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export const validationError = (fields?: Record<string, string>) =>
  new AppError(400, 'VALIDATION_ERROR', 'Перевірте введені дані', fields)

// One message for every login failure: it must not reveal which field is wrong (ТЗ 4.1.1-02).
export const invalidCredentialsError = () => new AppError(401, 'INVALID_CREDENTIALS', 'Невірний e-mail або пароль')

export const loginLockedError = () =>
  new AppError(429, 'LOGIN_LOCKED', 'Забагато невдалих спроб входу. Спробуйте через 15 хвилин')

export const emailTakenError = () => {
  const message = 'Користувач із таким e-mail уже існує'
  return new AppError(409, 'EMAIL_TAKEN', message, { email: message })
}

export const nicknameUnavailableError = () =>
  new AppError(503, 'NICKNAME_UNAVAILABLE', 'Не вдалося створити акаунт. Спробуйте ще раз')

export const unauthorizedError = () => new AppError(401, 'UNAUTHORIZED', 'Потрібно увійти в акаунт')

export const forbiddenError = () => new AppError(403, 'FORBIDDEN', 'Недостатньо прав')

export const notFoundError = () => new AppError(404, 'NOT_FOUND', 'Ресурс не знайдено')

export const rateLimitedError = () => new AppError(429, 'RATE_LIMITED', 'Забагато запитів. Спробуйте пізніше')
