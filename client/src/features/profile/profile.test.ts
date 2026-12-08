import { describe, expect, it, vi } from 'vitest'
import type { UserDto } from '@mataink/shared'
import type { AuthState } from '../auth/authContext.ts'
import { withUser } from '../auth/authState.ts'
import { decideRoute } from '../author/routeAccess.ts'
import { memberSinceLabel, profileView } from './profileView.ts'
import {
  checkAvatarFile,
  initialValues,
  planSave,
  runSave,
  savedMessage,
  validateSettings,
} from './settingsForm.ts'
import type { SaveRequests, SaveStep, SettingsValues } from './settingsForm.ts'

const user: UserDto = {
  id: 7,
  nickname: 'Emilia',
  email: 'emilia@example.com',
  role: 'reader',
  avatarUrl: 'https://storage.example/avatars/7/a',
  balance: 300,
  isAuthor: true,
  memberSince: '2024-01-15T10:00:00.000Z',
}
const form = (changes: Partial<SettingsValues> = {}): SettingsValues => ({ ...initialValues(user), ...changes })
const picture = { size: 1000, type: 'image/png' } as File
const KEEP = { kind: 'keep' } as const

describe('profileView: what each account sees', () => {
  it('a reader: balance, library, history and «Стати автором»', () => {
    expect(profileView({ role: 'reader', isAuthor: false })).toEqual({
      badge: 'ЧИТАЧ',
      balance: true,
      library: true,
      history: true,
      becomeAuthor: true,
      authorCabinet: false,
      moderationQueue: false,
    })
  })

  it('an author keeps the reader blocks and gets the cabinet', () => {
    expect(profileView({ role: 'reader', isAuthor: true })).toMatchObject({
      badge: 'АВТОР',
      balance: true,
      history: true,
      becomeAuthor: false,
      authorCabinet: true,
    })
  })

  it('a moderator has no balance, library, history or author things', () => {
    expect(profileView({ role: 'moderator', isAuthor: false })).toEqual({
      badge: 'МОДЕРАТОР',
      balance: false,
      library: false,
      history: false,
      becomeAuthor: false,
      authorCabinet: false,
      moderationQueue: true,
    })
  })

  it('the profile pages are for every signed-in account', () => {
    const moderator: AuthState = { status: 'authenticated', user: { ...user, role: 'moderator', isAuthor: false } }
    expect(decideRoute(moderator, 'signed-in')).toEqual({ kind: 'allow' })
    expect(decideRoute({ status: 'authenticated', user }, 'signed-in')).toEqual({ kind: 'allow' })
    expect(decideRoute({ status: 'guest' }, 'signed-in')).toEqual({ kind: 'login' })
  })

  it('formats the month of registration', () => {
    expect(memberSinceLabel(user.memberSince, 'UTC')).toBe('січень 2024')
  })
})

describe('validateSettings: only what changes is checked', () => {
  it('accepts an untouched form, also when the e-mail differs only in letter case', () => {
    expect(validateSettings(form(), user)).toEqual({})
    expect(validateSettings(form({ email: ' EMILIA@example.com ', nickname: ' Emilia ' }), user)).toEqual({})
  })

  it('checks a new nickname and a new e-mail with the rules of the server', () => {
    const errors = validateSettings(form({ nickname: 'a b', email: 'nope', currentPassword: 'x' }), user)
    expect(Object.keys(errors).sort()).toEqual(['email', 'nickname'])
  })

  it('needs the current password for a new e-mail, but not for a new nickname', () => {
    expect(validateSettings(form({ nickname: 'Nova' }), user)).toEqual({})
    expect(validateSettings(form({ email: 'new@example.com' }), user)).toEqual({
      currentPassword: 'Введіть поточний пароль',
    })
  })

  it('checks the new password and its confirmation', () => {
    expect(validateSettings(form({ newPassword: 'short1' }), user)).toEqual({
      currentPassword: 'Введіть поточний пароль',
      newPassword: 'Пароль має містити щонайменше 8 символів',
      newPasswordConfirm: 'Повторіть пароль',
    })
    expect(
      validateSettings(form({ currentPassword: 'x', newPassword: 'Passw0rdOk', newPasswordConfirm: 'Passw0rdNo' }), user),
    ).toEqual({ newPasswordConfirm: 'Паролі не збігаються' })
  })

  it('checks the avatar file before sending it', () => {
    expect(checkAvatarFile(picture)).toBeNull()
    expect(checkAvatarFile({ size: 2 * 1024 * 1024, type: 'image/webp' })).toBeNull()
    expect(checkAvatarFile({ size: 2 * 1024 * 1024 + 1, type: 'image/jpeg' })).toBe('Аватар завеликий: не більше 2 МБ')
    expect(checkAvatarFile({ size: 10, type: 'image/gif' })).toBe('Підтримуються лише зображення JPG, PNG та WebP')
  })
})

describe('planSave: which requests a save sends', () => {
  it('sends nothing for an untouched form', () => {
    expect(planSave(form(), user, KEEP)).toEqual([])
  })

  it('sends only the changed profile fields, and the password only with a new e-mail', () => {
    expect(planSave(form({ nickname: 'Nova', currentPassword: 'unused' }), user, KEEP)).toEqual([
      { kind: 'profile', body: { nickname: 'Nova' } },
    ])
    expect(planSave(form({ email: 'new@example.com', currentPassword: 'Passw0rdOk' }), user, KEEP)).toEqual([
      { kind: 'profile', body: { email: 'new@example.com', currentPassword: 'Passw0rdOk' } },
    ])
  })

  it('orders the requests: profile, password, avatar', () => {
    const values = form({ nickname: 'Nova', currentPassword: 'a', newPassword: 'b', newPasswordConfirm: 'b' })
    expect(planSave(values, user, { kind: 'upload', file: picture }).map((step) => step.kind)).toEqual([
      'profile',
      'password',
      'upload',
    ])
  })

  it('removes an avatar only when there is one', () => {
    expect(planSave(form(), user, { kind: 'remove' })).toEqual([{ kind: 'remove' }])
    expect(planSave(form(), { ...user, avatarUrl: null }, { kind: 'remove' })).toEqual([])
  })
})

describe('runSave', () => {
  const steps: SaveStep[] = [
    { kind: 'profile', body: { nickname: 'Nova' } },
    { kind: 'password', body: { currentPassword: 'a', newPassword: 'b', newPasswordConfirm: 'b' } },
    { kind: 'upload', file: picture },
  ]
  const requests = (): SaveRequests => ({
    updateProfile: vi.fn().mockResolvedValue({ ...user, nickname: 'Nova' }),
    changePassword: vi.fn().mockResolvedValue(undefined),
    uploadAvatar: vi.fn().mockResolvedValue({ ...user, nickname: 'Nova' }),
    removeAvatar: vi.fn().mockResolvedValue(user),
  })

  it('hands every returned user over, so the page changes without a reload', async () => {
    const onUser = vi.fn()
    const outcome = await runSave(steps, requests(), onUser)

    expect(outcome.failed).toBeNull()
    expect(onUser).toHaveBeenCalledTimes(2)
    expect(withUser({ status: 'authenticated', user }, onUser.mock.calls[0]![0] as UserDto)).toMatchObject({
      user: { nickname: 'Nova' },
    })
    expect(savedMessage(outcome)).toBe('Зміни збережено. На інших пристроях потрібно увійти знову.')
  })

  it('stops at the first failure and says what was saved', async () => {
    const calls = requests()
    const error = new Error('wrong password')
    calls.changePassword = vi.fn().mockRejectedValue(error)
    const outcome = await runSave(steps, calls, () => undefined)

    expect(outcome.failed).toEqual({ step: steps[1], error })
    expect(calls.uploadAvatar).not.toHaveBeenCalled()
    expect(savedMessage(outcome)).toBe('Уже збережено: нікнейм.')
  })

  it('has nothing to report when the first step fails', async () => {
    const calls = requests()
    calls.updateProfile = vi.fn().mockRejectedValue(new Error('taken'))
    const outcome = await runSave(steps, calls, () => undefined)

    expect(savedMessage(outcome)).toBeNull()
    expect(calls.changePassword).not.toHaveBeenCalled()
  })
})
