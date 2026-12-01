// Client-side validation with the same schemas as the server, so the rules and messages cannot drift apart.
import {
  emailSchema,
  hasLetterAndDigit,
  hasMinPasswordLength,
  loginSchema,
  registerSchema,
} from '@mataink/shared'
import type { LoginRequest, RegisterRequest } from '@mataink/shared'

export type FieldErrors<Values> = Partial<Record<keyof Values, string>>

interface Issue {
  path: PropertyKey[]
  message: string
}

/** The first message of every field. */
function toFieldErrors<Values>(issues: Issue[]): FieldErrors<Values> {
  const errors: Record<string, string> = {}
  for (const issue of issues) {
    const field = issue.path[0]
    if (typeof field === 'string') {
      errors[field] ??= issue.message
    }
  }
  return errors as FieldErrors<Values>
}

export function validateRegister(values: RegisterRequest): FieldErrors<RegisterRequest> {
  const result = registerSchema.safeParse(values)
  return result.success ? {} : toFieldErrors(result.error.issues)
}

export function validateLogin(values: LoginRequest): FieldErrors<LoginRequest> {
  const result = loginSchema.safeParse(values)
  const errors: FieldErrors<LoginRequest> = result.success ? {} : toFieldErrors(result.error.issues)
  // The server accepts any text here to keep its error generic; the form still points out an obvious typo.
  if (!errors.email) {
    const email = emailSchema.safeParse(values.email)
    if (!email.success) {
      errors.email = email.error.issues[0]?.message
    }
  }
  return errors
}

export const passwordRules = (password: string) => [
  { label: 'Щонайменше 8 символів', met: hasMinPasswordLength(password) },
  { label: 'Одна літера та одна цифра', met: hasLetterAndDigit(password) },
]
