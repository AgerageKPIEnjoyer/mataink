// The settings form (screen 4.14): one «Зберегти зміни» for everything. Which fields changed decides which requests
// are sent. The rules are the shared schemas, the same as on the server.
import {
  AVATAR_MAX_BYTES,
  emailSchema,
  IMAGE_CONTENT_TYPES,
  MEDIA_MESSAGES,
  nicknameSchema,
  passwordChangeSchema,
  PROFILE_MESSAGES,
} from '@mataink/shared'
import type { PasswordChangeRequest, ProfileUpdateRequest, UserDto } from '@mataink/shared'

export interface SettingsValues {
  nickname: string
  email: string
  /** One field for both changes that need it: the e-mail and the password. */
  currentPassword: string
  newPassword: string
  newPasswordConfirm: string
}

export type SettingsErrors = Partial<Record<keyof SettingsValues | 'avatar', string>>

/** What to do with the avatar when the form is saved. */
export type AvatarChange = { kind: 'keep' } | { kind: 'upload'; file: File } | { kind: 'remove' }

export type SaveStep =
  | { kind: 'profile'; body: ProfileUpdateRequest }
  | { kind: 'password'; body: PasswordChangeRequest }
  | { kind: 'upload'; file: File }
  | { kind: 'remove' }

type Stored = Pick<UserDto, 'nickname' | 'email' | 'avatarUrl'>

export const initialValues = (user: Stored): SettingsValues => ({
  nickname: user.nickname,
  email: user.email,
  currentPassword: '',
  newPassword: '',
  newPasswordConfirm: '',
})

export const nicknameChanged = (values: SettingsValues, user: Stored): boolean =>
  values.nickname.trim().normalize('NFC') !== user.nickname

export const emailChanged = (values: SettingsValues, user: Stored): boolean =>
  values.email.trim().toLowerCase() !== user.email.toLowerCase()

export const wantsPassword = (values: SettingsValues): boolean =>
  values.newPassword !== '' || values.newPasswordConfirm !== ''

/** Only what is being changed is checked. */
export function validateSettings(values: SettingsValues, user: Stored): SettingsErrors {
  const errors: SettingsErrors = {}
  const check = (field: 'nickname' | 'email', schema: typeof nicknameSchema | typeof emailSchema) => {
    const result = schema.safeParse(values[field])
    if (!result.success) errors[field] = result.error.issues[0]?.message
  }
  if (nicknameChanged(values, user)) check('nickname', nicknameSchema)
  if (emailChanged(values, user)) check('email', emailSchema)

  if (wantsPassword(values)) {
    const result = passwordChangeSchema.safeParse(values)
    for (const issue of result.success ? [] : result.error.issues) {
      const field = issue.path[0]
      if (field === 'newPassword' || field === 'newPasswordConfirm') errors[field] ??= issue.message
    }
  }
  if ((emailChanged(values, user) || wantsPassword(values)) && values.currentPassword === '') {
    errors.currentPassword = PROFILE_MESSAGES.currentPasswordRequired
  }
  return errors
}

/** Before sending; the server decides by the content of the file. */
export function checkAvatarFile(file: Pick<File, 'size' | 'type'>): string | null {
  if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type)) return MEDIA_MESSAGES.imageTypeUnsupported
  return file.size > AVATAR_MAX_BYTES ? MEDIA_MESSAGES.avatarTooLarge : null
}

/**
 * The requests of one save, in order. Those that ask for the current password go first, so that a wrong one is
 * noticed before anything else is changed.
 */
export function planSave(values: SettingsValues, user: Stored, avatar: AvatarChange): SaveStep[] {
  const steps: SaveStep[] = []
  const profile: ProfileUpdateRequest = {}
  if (nicknameChanged(values, user)) profile.nickname = values.nickname
  if (emailChanged(values, user)) {
    profile.email = values.email
    profile.currentPassword = values.currentPassword
  }
  if (Object.keys(profile).length > 0) steps.push({ kind: 'profile', body: profile })
  if (wantsPassword(values)) {
    const { currentPassword, newPassword, newPasswordConfirm } = values
    steps.push({ kind: 'password', body: { currentPassword, newPassword, newPasswordConfirm } })
  }
  if (avatar.kind === 'upload') steps.push({ kind: 'upload', file: avatar.file })
  if (avatar.kind === 'remove' && user.avatarUrl) steps.push({ kind: 'remove' })
  return steps
}

export interface SaveRequests {
  updateProfile(body: ProfileUpdateRequest): Promise<UserDto>
  changePassword(body: PasswordChangeRequest): Promise<void>
  uploadAvatar(file: File): Promise<UserDto>
  removeAvatar(): Promise<UserDto>
}

export interface SaveOutcome {
  saved: SaveStep[]
  failed: { step: SaveStep; error: unknown } | null
}

/** Stops at the first failure. `onUser` receives the user after every step that returns it. */
export async function runSave(
  steps: readonly SaveStep[],
  requests: SaveRequests,
  onUser: (user: UserDto) => void,
): Promise<SaveOutcome> {
  const saved: SaveStep[] = []
  for (const step of steps) {
    try {
      if (step.kind === 'password') await requests.changePassword(step.body)
      else if (step.kind === 'profile') onUser(await requests.updateProfile(step.body))
      else if (step.kind === 'upload') onUser(await requests.uploadAvatar(step.file))
      else onUser(await requests.removeAvatar())
    } catch (error) {
      return { saved, failed: { step, error } }
    }
    saved.push(step)
  }
  return { saved, failed: null }
}

function stepNames(step: SaveStep): string[] {
  if (step.kind === 'password') return ['пароль']
  if (step.kind !== 'profile') return ['аватар']
  return [step.body.nickname !== undefined && 'нікнейм', step.body.email !== undefined && 'e-mail'].filter(
    (name): name is string => typeof name === 'string',
  )
}

/** What to say about the steps that went through; null when none did. */
export function savedMessage({ saved, failed }: SaveOutcome): string | null {
  if (saved.length === 0) return null
  const sessions = saved.some((step) => step.kind === 'password')
    ? ' На інших пристроях потрібно увійти знову.'
    : ''
  if (!failed) return `Зміни збережено.${sessions}`
  return `Уже збережено: ${saved.flatMap(stepNames).join(', ')}.${sessions}`
}
