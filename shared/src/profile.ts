// Profile settings (ТЗ 4.1.2-04, 4.1.2-05): rules, messages and request schemas used by the API and the client.
import * as z from 'zod'
import { emailSchema, LOGIN_PASSWORD_MAX_LENGTH, newPasswordSchema, VALIDATION_MESSAGES } from './auth.js'

export const NICKNAME_MIN_LENGTH = 3
export const NICKNAME_MAX_LENGTH = 30

/**
 * Latin and Ukrainian letters, digits, ".", "_" and "-", written for a regular expression class (with the "u" flag).
 * The initial nickname of a new account is built from the same set.
 */
export const NICKNAME_CHARACTERS = 'A-Za-z0-9._\\-А-ЩЬЮЯЄІЇҐа-щьюяєіїґ'

export const PROFILE_MESSAGES = {
  nicknameRequired: 'Введіть нікнейм',
  nicknameLength: 'Нікнейм має містити від 3 до 30 символів',
  nicknameCharacters: 'Дозволені лише українські та латинські літери, цифри, крапка, дефіс і підкреслення',
  nicknameTaken: 'Цей нікнейм уже зайнятий',
  currentPasswordRequired: 'Введіть поточний пароль',
  currentPasswordWrong: 'Невірний поточний пароль',
  attemptsLocked: 'Забагато невдалих спроб. Спробуйте через 15 хвилин',
} as const

const nicknamePattern = new RegExp(`^[${NICKNAME_CHARACTERS}]+$`, 'u')

export const nicknameSchema = z
  .string({ error: PROFILE_MESSAGES.nicknameRequired })
  .trim()
  .normalize('NFC')
  .min(1, { error: PROFILE_MESSAGES.nicknameRequired, abort: true })
  .min(NICKNAME_MIN_LENGTH, { error: PROFILE_MESSAGES.nicknameLength, abort: true })
  .max(NICKNAME_MAX_LENGTH, { error: PROFILE_MESSAGES.nicknameLength, abort: true })
  .regex(nicknamePattern, { error: PROFILE_MESSAGES.nicknameCharacters })

// Like the login password: only an upper bound, so that a wrong password is always answered the same way.
const currentPasswordSchema = z
  .string({ error: PROFILE_MESSAGES.currentPasswordRequired })
  .max(LOGIN_PASSWORD_MAX_LENGTH, { error: VALIDATION_MESSAGES.passwordTooLong })

/**
 * Body of PATCH /api/profile. A field that is left out stays as it is. The current password is needed only when the
 * e-mail really changes, which the server finds out.
 */
export const profileUpdateSchema = z.object({
  nickname: nicknameSchema.optional(),
  email: emailSchema.optional(),
  currentPassword: currentPasswordSchema.optional(),
})

const passwordChangeShape = {
  currentPassword: currentPasswordSchema.min(1, { error: PROFILE_MESSAGES.currentPasswordRequired }),
  newPassword: newPasswordSchema,
  newPasswordConfirm: z
    .string({ error: VALIDATION_MESSAGES.passwordConfirmRequired })
    .min(1, { error: VALIDATION_MESSAGES.passwordConfirmRequired }),
}

/** Body of POST /api/auth/password. */
export const passwordChangeSchema = z
  .object(passwordChangeShape)
  .refine((data) => data.newPassword === data.newPasswordConfirm, {
    error: VALIDATION_MESSAGES.passwordMismatch,
    path: ['newPasswordConfirm'],
    // Report the mismatch even when another field is invalid.
    when: (payload) =>
      z.object({ newPassword: z.string(), newPasswordConfirm: z.string().min(1) }).safeParse(payload.value).success,
  })

export type ProfileUpdateRequest = z.input<typeof profileUpdateSchema>
export type ProfileUpdate = z.output<typeof profileUpdateSchema>
export type PasswordChangeRequest = z.input<typeof passwordChangeSchema>
