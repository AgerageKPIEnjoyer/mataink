// Units that need no database: nickname rules, the in-memory lock, nickname exhaustion and configuration.
import { describe, expect, it, vi } from 'vitest'
import { loadAuthConfig } from '../src/config/auth.js'
import { parseTrustProxy } from '../src/config/env.js'
import { createLoggerWithSink } from '../src/logger.js'
import type { UserRepository } from '../src/repositories/userRepository.js'
import { createStorageService } from '../src/services/storageService.js'
import { createLoginAttemptTracker } from '../src/services/loginAttemptTracker.js'
import { nicknameCandidates } from '../src/services/nickname.js'
import { createSecurityService } from '../src/services/securityService.js'
import { createAccessTokenService } from '../src/services/tokens.js'
import { authConfig, testStorage } from './testApp.js'

const fixedDigits = (count: number) => '4821375'.slice(0, count)
const candidates = (localPart: string) => [...nicknameCandidates(localPart, fixedDigits)]

describe('nicknameCandidates', () => {
  it.each([
    ['john.doe_the-2nd', 'john.doe_the-2nd'],
    ['John+spam', 'Johnspam'],
    ["o'brien", 'obrien'],
    ['Іван.Їжак', 'Іван.Їжак'],
    ['ab', 'ab4821'],
    ['a+', 'a4821'],
    ["+'", 'user4821'],
    ['a'.repeat(40), 'a'.repeat(30)],
  ])('turns "%s" into "%s"', (localPart, expected) => {
    expect(candidates(localPart)[0]).toBe(expected)
  })

  it('numbers collisions and keeps every candidate within 3-30 characters', () => {
    expect(candidates('john').slice(0, 3)).toEqual(['john', 'john2', 'john3'])

    const long = candidates('b'.repeat(64))
    expect(long[1]).toBe(`${'b'.repeat(29)}2`)
    expect(long.every((name) => name.length >= 3 && name.length <= 30)).toBe(true)
  })

  it('gives a bounded list that ends with random suffixes', () => {
    const all = candidates('john')
    expect(all).toHaveLength(25)
    expect(all.at(-1)).toBe('john482137')
  })
})

describe('createLoginAttemptTracker', () => {
  it('locks at the limit and starts again after the lock', () => {
    let time = 0
    const tracker = createLoginAttemptTracker({ maxAttempts: 3, lockSeconds: 60, now: () => time })

    expect([1, 2, 3].map(() => tracker.reserve('a')?.lockedNow)).toEqual([false, false, true])
    expect(tracker.reserve('a')).toBeNull()
    time = 60_000
    expect(tracker.reserve('a')).toEqual({ lockedNow: false })
  })

  it('drops the least recently used entry when full', () => {
    const tracker = createLoginAttemptTracker({ maxAttempts: 2, lockSeconds: 60, maxEntries: 2 })
    tracker.reserve('a')
    tracker.reserve('b')
    tracker.reserve('c')

    // "a" was forgotten, so it counts from the beginning; "c" is still remembered.
    expect(tracker.reserve('c')).toEqual({ lockedNow: true })
    expect(tracker.reserve('a')).toEqual({ lockedNow: false })
  })
})

describe('registration when every nickname candidate is taken', () => {
  it('stops with a clear error and logs it', async () => {
    const insertReader = vi.fn().mockResolvedValue({ ok: false, conflict: 'nickname' })
    const logLines: string[] = []
    const security = createSecurityService({
      users: { insertReader } as unknown as UserRepository,
      runInTransaction: () => Promise.reject(new Error('registration must not use a transaction')),
      accessTokens: createAccessTokenService(authConfig),
      refreshTokenTtlSeconds: 60,
      logger: createLoggerWithSink((_level, line) => logLines.push(line)),
      storage: createStorageService(testStorage),
      findUnreferencedKeys: () => Promise.resolve([]),
    })

    await expect(
      security.register('taken@example.com', 'Passw0rdOk', { ip: '127.0.0.1', userAgent: undefined }),
    ).rejects.toMatchObject({ status: 503, code: 'NICKNAME_UNAVAILABLE' })
    expect(insertReader).toHaveBeenCalledTimes(25)
    expect(logLines.join()).toContain('register_nickname_unavailable')
  })
})

describe('configuration', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['1', 1],
    ['loopback', 'loopback'],
  ])('reads TRUST_PROXY=%s', (value, expected) => {
    expect(parseTrustProxy(value)).toBe(expected)
  })

  it('rejects TRUST_PROXY=true', () => {
    expect(() => parseTrustProxy('true')).toThrow('TRUST_PROXY')
  })

  it('requires a long JWT secret', () => {
    expect(() => loadAuthConfig({})).toThrow('JWT_SECRET')
    expect(() => loadAuthConfig({ JWT_SECRET: 'short' })).toThrow('JWT_SECRET')
  })

  it('refuses the example secret in production', () => {
    const JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789'
    expect(() => loadAuthConfig({ JWT_SECRET, NODE_ENV: 'production' })).toThrow('JWT_SECRET')
    expect(loadAuthConfig({ JWT_SECRET }).refreshTokenTtlSeconds).toBe(604800)
  })

  it('does not allow token lifetimes above the specified limits', () => {
    const JWT_SECRET = 'x'.repeat(40)
    expect(() => loadAuthConfig({ JWT_SECRET, ACCESS_TOKEN_TTL_SECONDS: '901' })).toThrow('ACCESS_TOKEN_TTL_SECONDS')
    expect(() => loadAuthConfig({ JWT_SECRET, REFRESH_TOKEN_TTL_SECONDS: '604801' })).toThrow(
      'REFRESH_TOKEN_TTL_SECONDS',
    )
  })
})
