import { describe, expect, it } from 'vitest'
import type { UserDto } from '@mataink/shared'
import type { AuthState } from '../auth/authContext.ts'
import { decideRoute } from './routeAccess.ts'
import type { RouteRequirement } from './routeAccess.ts'

const user = (overrides: Partial<UserDto>): AuthState => ({
  status: 'authenticated',
  user: { id: 1, nickname: 'n', email: 'e@example.com', role: 'reader', avatarUrl: null, balance: 0, isAuthor: false, memberSince: '2026-01-15T10:00:00.000Z', ...overrides },
})

const guest: AuthState = { status: 'guest' }
const loading: AuthState = { status: 'loading' }
const reader = user({})
const author = user({ isAuthor: true })
const moderator = user({ role: 'moderator' })

describe('decideRoute', () => {
  it('waits while the session is being restored, whatever the page', () => {
    for (const requirement of ['signed-in', 'reader', 'author', 'moderator'] as RouteRequirement[]) {
      expect(decideRoute(loading, requirement)).toEqual({ kind: 'wait' })
    }
  })

  it('sends a guest to the login page', () => {
    for (const requirement of ['signed-in', 'reader', 'author', 'moderator'] as RouteRequirement[]) {
      expect(decideRoute(guest, requirement)).toEqual({ kind: 'login' })
    }
  })

  it('lets a reader in to the reader pages only', () => {
    expect(decideRoute(reader, 'reader').kind).toBe('allow')
    expect(decideRoute(reader, 'author').kind).toBe('home')
    expect(decideRoute(reader, 'moderator').kind).toBe('home')
  })

  it('lets an author in to the reader and author pages', () => {
    expect(decideRoute(author, 'reader').kind).toBe('allow')
    expect(decideRoute(author, 'author').kind).toBe('allow')
    expect(decideRoute(author, 'moderator').kind).toBe('home')
  })

  it('lets a moderator in to the moderation only', () => {
    expect(decideRoute(moderator, 'moderator').kind).toBe('allow')
    expect(decideRoute(moderator, 'reader').kind).toBe('home')
    expect(decideRoute(moderator, 'author').kind).toBe('home')
  })

  it('does not trust the author flag of a moderator', () => {
    expect(decideRoute(user({ role: 'moderator', isAuthor: true }), 'author').kind).toBe('home')
  })
})
