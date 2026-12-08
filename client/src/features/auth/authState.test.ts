import { describe, expect, it } from 'vitest'
import type { UserDto } from '@mataink/shared'
import type { AuthState } from './authContext.ts'
import { withBalance, withUser } from './authState.ts'

const user: UserDto = {
  id: 1,
  nickname: 'Reader',
  email: 'reader@example.com',
  role: 'reader',
  avatarUrl: null,
  balance: 100,
  isAuthor: false,
  memberSince: '2026-01-15T10:00:00.000Z',
}
const signedIn: AuthState = { status: 'authenticated', user }

describe('withBalance: the balance in the header', () => {
  it('changes only the balance of the signed-in user', () => {
    expect(withBalance(signedIn, 90)).toEqual({ status: 'authenticated', user: { ...user, balance: 90 } })
    expect(user.balance).toBe(100)
  })

  it('keeps the same state when nothing changes, so nothing is redrawn', () => {
    expect(withBalance(signedIn, 100)).toBe(signedIn)
  })

  it('ignores a balance for a guest', () => {
    const guest: AuthState = { status: 'guest' }
    expect(withBalance(guest, 5)).toBe(guest)
  })
})

describe('withUser', () => {
  it('takes fresh data of the same user', () => {
    expect(withUser(signedIn, { ...user, balance: 600 })).toEqual({ status: 'authenticated', user: { ...user, balance: 600 } })
  })

  it('ignores a late answer after a logout or for another account', () => {
    const guest: AuthState = { status: 'guest' }
    expect(withUser(guest, user)).toBe(guest)
    expect(withUser(signedIn, { ...user, id: 2 })).toBe(signedIn)
  })
})
