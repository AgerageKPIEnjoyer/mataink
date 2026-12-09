import { describe, expect, it } from 'vitest'
import type { UserDto } from '@mataink/shared'
import type { AuthState } from '../auth/authContext.ts'
import { getRedirectPath } from '../auth/redirect.ts'
import { isModeratorPath, moderatorRedirect, pathAfterLogin } from './moderatorRoutes.ts'

const user = (overrides: Partial<UserDto>): AuthState => ({
  status: 'authenticated',
  user: { id: 1, nickname: 'n', email: 'e@example.com', role: 'reader', avatarUrl: null, balance: 0, isAuthor: false, memberSince: '2026-01-15T10:00:00.000Z', ...overrides },
})

const moderator = user({ role: 'moderator' })
const reader = user({})
const author = user({ isAuthor: true })
const guest: AuthState = { status: 'guest' }
const loading: AuthState = { status: 'loading' }

const OWN = ['/moderation', '/moderation/', '/moderation?page=2', '/moderation/episodes/25', '/moderation/episodes/25?x=1#top', '/profile', '/profile/settings', '/notifications']
const OTHER = ['/', '/search', '/search?q=titan', '/comics/3', '/comics/3/episodes/2', '/library', '/transactions', '/author', '/author/comics/new', '/author/episodes/4/edit', '/protected', '/nowhere']

describe('isModeratorPath', () => {
  it.each(OWN)('%s belongs to the moderator', (address) => expect(isModeratorPath(address)).toBe(true))
  it.each(OTHER)('%s does not', (address) => expect(isModeratorPath(address)).toBe(false))

  it('does not take a path that only starts with the same letters', () => {
    expect(isModeratorPath('/moderation-queue')).toBe(false)
    expect(isModeratorPath('/profiles')).toBe(false)
    expect(isModeratorPath('/notifications2')).toBe(false)
    expect(isModeratorPath('/comics/1?next=/moderation')).toBe(false)
  })

  it('does not tell the case of letters apart, as the router does not', () => {
    expect(isModeratorPath('/Profile')).toBe(true)
    expect(isModeratorPath('/MODERATION/episodes/3')).toBe(true)
  })
})

describe('moderatorRedirect', () => {
  it.each(OTHER)('sends a moderator from %s to the queue', (address) => {
    expect(moderatorRedirect(moderator, address)).toBe('/moderation')
  })

  it.each(OWN)('leaves a moderator on %s (also after a refresh of the page)', (address) => {
    expect(moderatorRedirect(moderator, address)).toBeNull()
  })

  it('leaves the login and registration pages to GuestOnly, which keeps a saved page of the moderator', () => {
    expect(moderatorRedirect(moderator, '/login')).toBeNull()
    expect(moderatorRedirect(moderator, '/register')).toBeNull()
  })

  it('never moves anyone else', () => {
    for (const auth of [reader, author, guest, loading]) {
      for (const address of [...OWN, ...OTHER]) expect(moderatorRedirect(auth, address), address).toBeNull()
    }
  })
})

describe('pathAfterLogin', () => {
  it('sends a moderator to the queue, whatever page was saved outside the moderator sections', () => {
    for (const saved of ['/', '/comics/3', '/comics/3/episodes/1', '/library', '/author', '/search?q=x']) {
      expect(pathAfterLogin('moderator', saved), saved).toBe('/moderation')
    }
  })

  it('keeps a saved page inside the moderation section, the profile, the settings or the notifications', () => {
    for (const saved of ['/moderation/episodes/9', '/moderation?page=3', '/profile', '/profile/settings', '/notifications']) {
      expect(pathAfterLogin('moderator', saved), saved).toBe(saved)
    }
  })

  it('does not change where a reader or an author goes', () => {
    expect(pathAfterLogin('reader', '/')).toBe('/')
    expect(pathAfterLogin('reader', '/comics/3')).toBe('/comics/3')
    expect(pathAfterLogin('reader', '/author')).toBe('/author')
  })

  it('works on what the login page really keeps: no saved page means the queue for a moderator', () => {
    expect(pathAfterLogin('moderator', getRedirectPath(undefined))).toBe('/moderation')
    expect(pathAfterLogin('moderator', getRedirectPath({ from: '/comics/5' }))).toBe('/moderation')
    expect(pathAfterLogin('moderator', getRedirectPath({ from: '/profile' }))).toBe('/profile')
    expect(pathAfterLogin('moderator', getRedirectPath({ from: '//evil.example' }))).toBe('/moderation')
  })
})
