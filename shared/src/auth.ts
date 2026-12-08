// Registration and login: validation rules, DTOs and error codes used by both the API and the client.
import * as z from 'zod'
import type { UserRole } from './enums.js'

export const EMAIL_MAX_LENGTH = 255
export const PASSWORD_MIN_LENGTH = 8
// bcrypt silently ignores everything after 72 bytes, so longer passwords are rejected instead.
export const PASSWORD_MAX_BYTES = 72

// Upper bound for the login password: only protects the server from oversized input.
// It is deliberately above the registration limit, so a too long password still gets the generic login error.
export const LOGIN_PASSWORD_MAX_LENGTH = 1000

export const VALIDATION_MESSAGES = {
  emailRequired: 'Введіть e-mail',
  emailInvalid: 'Введіть коректну адресу e-mail',
  emailTooLong: 'Адреса e-mail занадто довга',
  passwordRequired: 'Введіть пароль',
  passwordTooShort: 'Пароль має містити щонайменше 8 символів',
  passwordNeedsLetterAndDigit: 'Пароль має містити принаймні одну літеру та одну цифру',
  passwordTooLong: 'Пароль занадто довгий',
  passwordConfirmRequired: 'Повторіть пароль',
  passwordMismatch: 'Паролі не збігаються',
} as const

export const hasMinPasswordLength = (password: string): boolean => [...password].length >= PASSWORD_MIN_LENGTH

export const hasLetterAndDigit = (password: string): boolean => /\p{L}/u.test(password) && /[0-9]/.test(password)

export const isPasswordWithinMaxLength = (password: string): boolean =>
  new TextEncoder().encode(password).length <= PASSWORD_MAX_BYTES

/**
 * E-mail of a new account, trimmed. The typed letter case is kept here because the initial nickname is derived
 * from it; the server lower-cases the address before storing it.
 */
export const emailSchema = z
  .string({ error: VALIDATION_MESSAGES.emailRequired })
  .trim()
  .min(1, { error: VALIDATION_MESSAGES.emailRequired, abort: true })
  .max(EMAIL_MAX_LENGTH, { error: VALIDATION_MESSAGES.emailTooLong, abort: true })
  .pipe(z.email({ error: VALIDATION_MESSAGES.emailInvalid }))

/** Password of a new account. Never trimmed. */
export const newPasswordSchema = z
  .string({ error: VALIDATION_MESSAGES.passwordRequired })
  .min(1, { error: VALIDATION_MESSAGES.passwordRequired, abort: true })
  .refine(hasMinPasswordLength, { error: VALIDATION_MESSAGES.passwordTooShort, abort: true })
  .refine(isPasswordWithinMaxLength, { error: VALIDATION_MESSAGES.passwordTooLong, abort: true })
  .refine(hasLetterAndDigit, { error: VALIDATION_MESSAGES.passwordNeedsLetterAndDigit })

// z.object drops unknown keys, so a "role" sent by a client never reaches the service.
export const registerSchema = z
  .object({
    email: emailSchema,
    password: newPasswordSchema,
    passwordConfirm: z
      .string({ error: VALIDATION_MESSAGES.passwordConfirmRequired })
      .min(1, { error: VALIDATION_MESSAGES.passwordConfirmRequired }),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    error: VALIDATION_MESSAGES.passwordMismatch,
    path: ['passwordConfirm'],
    // Report the mismatch even when another field is invalid.
    when: (payload) => z.object({ password: z.string(), passwordConfirm: z.string().min(1) }).safeParse(payload.value).success,
  })

// Login only checks that both values are present and reasonably small. A malformed e-mail or a password that
// breaks the registration rules must get the same generic error as a wrong one (ТЗ 4.1.1-02).
export const loginSchema = z.object({
  email: z
    .string({ error: VALIDATION_MESSAGES.emailRequired })
    .trim()
    .min(1, { error: VALIDATION_MESSAGES.emailRequired })
    .max(EMAIL_MAX_LENGTH, { error: VALIDATION_MESSAGES.emailTooLong }),
  password: z
    .string({ error: VALIDATION_MESSAGES.passwordRequired })
    .min(1, { error: VALIDATION_MESSAGES.passwordRequired })
    .max(LOGIN_PASSWORD_MAX_LENGTH, { error: VALIDATION_MESSAGES.passwordTooLong }),
})

export type RegisterRequest = z.input<typeof registerSchema>
export type LoginRequest = z.input<typeof loginSchema>

export interface UserDto {
  id: number
  nickname: string
  email: string
  role: UserRole
  avatarUrl: string | null
  balance: number
  /** True when the user has an author profile. */
  isAuthor: boolean
  /** ISO time of the registration. */
  memberSince: string
}

export interface AuthResponse {
  accessToken: string
  user: UserDto
}

export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_CREDENTIALS',
  'LOGIN_LOCKED',
  'EMAIL_TAKEN',
  'NICKNAME_UNAVAILABLE',
  'RATE_LIMITED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
  'PACKAGE_NOT_FOUND',
  'EPISODE_FREE',
  'OWN_EPISODE',
  'PURCHASES_BLOCKED',
  'PRICE_CHANGED',
  'INSUFFICIENT_FUNDS',
  'INVALID_SIGNATURE',
  'PAYMENT_GATEWAY_ERROR',
  'AUTHOR_REQUIRED',
  'COMIC_LOCKED',
  'EPISODE_LOCKED',
  'EPISODE_REJECTED',
  'EPISODE_INCOMPLETE',
  'UNSUPPORTED_FILE',
  'INVALID_FILE',
  'PAGE_LIMIT',
  'NOT_ON_MODERATION',
  'NICKNAME_TAKEN',
  'INVALID_CURRENT_PASSWORD',
  'ATTEMPTS_LOCKED',
] as const
export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode
    message: string
    /** Messages for single input fields, keyed by field name. */
    fields?: Record<string, string>
    /** Numbers the client needs to react: PRICE_CHANGED {price}, INSUFFICIENT_FUNDS {required, balance, missing}. */
    details?: Record<string, number>
  }
}
