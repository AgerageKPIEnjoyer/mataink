import { describe, expect, it } from 'vitest'
import { getRedirectPath } from './redirect.ts'
import { passwordRules, validateLogin, validateRegister } from './validation.ts'

const valid = { email: 'reader@example.com', password: 'Passw0rdOk', passwordConfirm: 'Passw0rdOk' }

describe('validateRegister', () => {
  it('accepts valid values, also with spaces around the e-mail', () => {
    expect(validateRegister(valid)).toEqual({})
    expect(validateRegister({ ...valid, email: '  reader@example.com ' })).toEqual({})
  })

  it('asks for every missing value', () => {
    expect(validateRegister({ email: '', password: '', passwordConfirm: '' })).toEqual({
      email: 'Введіть e-mail',
      password: 'Введіть пароль',
      passwordConfirm: 'Повторіть пароль',
    })
  })

  it('rejects a malformed e-mail', () => {
    expect(validateRegister({ ...valid, email: 'reader@' }).email).toBe('Введіть коректну адресу e-mail')
  })

  it.each([
    ['Ab12345', 'Пароль має містити щонайменше 8 символів'],
    ['abcdefgh', 'Пароль має містити принаймні одну літеру та одну цифру'],
    ['12345678', 'Пароль має містити принаймні одну літеру та одну цифру'],
    [`A1${'x'.repeat(71)}`, 'Пароль занадто довгий'],
    [`1${'ї'.repeat(36)}`, 'Пароль занадто довгий'],
  ])('rejects the password %s', (password, message) => {
    expect(validateRegister({ ...valid, password, passwordConfirm: password })).toEqual({ password: message })
  })

  it('reports a mismatch, also while another field is invalid', () => {
    expect(validateRegister({ ...valid, email: 'bad', passwordConfirm: 'Passw0rdNo' })).toEqual({
      email: 'Введіть коректну адресу e-mail',
      passwordConfirm: 'Паролі не збігаються',
    })
  })
})

describe('validateLogin', () => {
  it('does not apply the registration password rules', () => {
    expect(validateLogin({ email: 'reader@example.com', password: 'short' })).toEqual({})
  })

  it('requires both values and a well-formed e-mail', () => {
    expect(validateLogin({ email: '', password: '' })).toEqual({
      email: 'Введіть e-mail',
      password: 'Введіть пароль',
    })
    expect(validateLogin({ email: 'reader', password: 'x' })).toEqual({ email: 'Введіть коректну адресу e-mail' })
  })
})

describe('passwordRules', () => {
  const met = (password: string) => passwordRules(password).map((rule) => rule.met)

  it('tracks both rules of the checklist', () => {
    expect(met('')).toEqual([false, false])
    expect(met('abcdefgh')).toEqual([true, false])
    expect(met('a1')).toEqual([false, true])
    expect(met('пароль-1')).toEqual([true, true])
  })
})

describe('getRedirectPath', () => {
  it('returns an internal path from the router state', () => {
    expect(getRedirectPath({ from: '/protected?tab=1#top' })).toBe('/protected?tab=1#top')
  })

  it.each([
    null,
    undefined,
    'text',
    {},
    { from: 42 },
    { from: 'https://evil.example' },
    { from: '//evil.example' },
    { from: '/\\evil.example' },
    { from: 'protected' },
    { from: '/login' },
    { from: '/register?x=1' },
  ])('falls back to the catalog for %o', (state) => {
    expect(getRedirectPath(state)).toBe('/')
  })
})
