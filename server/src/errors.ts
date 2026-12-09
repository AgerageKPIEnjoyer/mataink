// Typed application errors. The error middleware turns them into HTTP responses; their messages are shown to users.
import { LIKE_MESSAGES, MODERATION_MESSAGES, PROFILE_MESSAGES, RATING_MESSAGES } from '@mataink/shared'
import type { ApiErrorCode } from '@mataink/shared'

export class AppError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  readonly fields: Record<string, string> | undefined
  readonly details: Record<string, number> | undefined

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    fields?: Record<string, string>,
    details?: Record<string, number>,
  ) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.fields = fields
    this.details = details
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

// --- Profile settings --------------------------------------------------------------------------------------------

export const nicknameTakenError = () =>
  new AppError(409, 'NICKNAME_TAKEN', PROFILE_MESSAGES.nicknameTaken, { nickname: PROFILE_MESSAGES.nicknameTaken })

// A 400, not a 401: the client takes a 401 for an expired access token and would send the password again.
export const invalidCurrentPasswordError = () =>
  new AppError(400, 'INVALID_CURRENT_PASSWORD', PROFILE_MESSAGES.currentPasswordWrong, {
    currentPassword: PROFILE_MESSAGES.currentPasswordWrong,
  })

/** The login lock, met while the settings ask for the current password: the same lock, worded for that place. */
export const attemptsLockedError = () => new AppError(429, 'ATTEMPTS_LOCKED', PROFILE_MESSAGES.attemptsLocked)

export const unauthorizedError = () => new AppError(401, 'UNAUTHORIZED', 'Потрібно увійти в акаунт')

export const forbiddenError = () => new AppError(403, 'FORBIDDEN', 'Недостатньо прав')

export const ownComicRatingError = () => new AppError(403, 'FORBIDDEN', RATING_MESSAGES.ownComic)

export const ownEpisodeLikeError = () => new AppError(403, 'FORBIDDEN', LIKE_MESSAGES.ownEpisode)

export const likePurchaseRequiredError = () => new AppError(403, 'FORBIDDEN', LIKE_MESSAGES.purchaseRequired)

export const notFoundError = () => new AppError(404, 'NOT_FOUND', 'Ресурс не знайдено')

export const rateLimitedError = () => new AppError(429, 'RATE_LIMITED', 'Забагато запитів. Спробуйте пізніше')

export const packageNotFoundError = () => new AppError(404, 'PACKAGE_NOT_FOUND', 'Цей пакет монет недоступний')

export const episodeFreeError = () =>
  new AppError(409, 'EPISODE_FREE', 'Цей епізод безкоштовний, купувати його не потрібно')

export const ownEpisodeError = () => new AppError(409, 'OWN_EPISODE', 'Власні епізоди доступні вам без купівлі')

export const purchasesBlockedError = () =>
  new AppError(409, 'PURCHASES_BLOCKED', 'Нові купівлі епізодів цього твору заблоковано модератором')

export const priceChangedError = (price: number) =>
  new AppError(409, 'PRICE_CHANGED', `Ціна епізоду змінилася: тепер ${price} C. Підтвердьте купівлю ще раз`, undefined, {
    price,
  })

export const insufficientFundsError = (required: number, balance: number) =>
  new AppError(402, 'INSUFFICIENT_FUNDS', 'Недостатньо монет на балансі', undefined, {
    required,
    balance,
    missing: required - balance,
  })

export const invalidSignatureError = () => new AppError(401, 'INVALID_SIGNATURE', 'Недійсний підпис повідомлення')

export const paymentGatewayError = () =>
  new AppError(502, 'PAYMENT_GATEWAY_ERROR', 'Платіжний шлюз не підтвердив оплату. Створіть новий платіж')

// --- Author cabinet ----------------------------------------------------------------------------------------------

export const authorRequiredError = () => new AppError(403, 'AUTHOR_REQUIRED', 'Спершу активуйте авторський профіль')

export const comicLockedError = (
  message = 'Проєкт можна редагувати лише доти, доки він є чернеткою й жоден його епізод не на модерації',
) => new AppError(409, 'COMIC_LOCKED', message)

export const episodeLockedError = (message: string) => new AppError(409, 'EPISODE_LOCKED', message)

export const episodeRejectedError = () =>
  new AppError(
    409,
    'EPISODE_REJECTED',
    'Відхилений епізод не можна подати повторно. Створіть новий епізод або видаліть цей',
  )

export const episodeIncompleteError = (issues: string[]) =>
  new AppError(409, 'EPISODE_INCOMPLETE', `Епізод ще не готовий до модерації: ${issues.map((issue) => issue.charAt(0).toLowerCase() + issue.slice(1)).join('; ')}`)

export const pageLimitError = () =>
  new AppError(409, 'PAGE_LIMIT', 'В епізоді може бути не більше 200 сторінок')

/** A verdict on an episode that is not waiting for one (anymore). */
export const notOnModerationError = () => new AppError(409, 'NOT_ON_MODERATION', MODERATION_MESSAGES.notOnModeration)

/** A file of a type that is not accepted (decided by its content, never by its name). */
export const unsupportedFileError = (message: string) => new AppError(415, 'UNSUPPORTED_FILE', message)

/** A file of an accepted type that breaks a rule: too wide, damaged, an archive with a forbidden entry. */
export const invalidFileError = (message: string) => new AppError(400, 'INVALID_FILE', message)

export const payloadTooLargeError = (message: string) => new AppError(413, 'PAYLOAD_TOO_LARGE', message)
