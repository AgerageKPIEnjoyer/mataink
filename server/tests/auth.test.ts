// API tests against the real test database (see tests/globalSetup.ts).
import { createHash } from 'node:crypto'
import type { Express } from 'express'
import request from 'supertest'
import type { Response } from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'
import type { TestApp } from './testApp.js'

const PASSWORD = 'Passw0rdOk'
const MODERATOR = { email: 'moderator@mataink.local', password: 'Moderator2026' }

const pool = createTestPool()
let testApp: TestApp
let app: Express

beforeEach(async () => {
  // Comics of other test files would block deleting their authors.
  await pool.query('DELETE FROM comic')
  // Deleting (not TRUNCATE) keeps the moderator and cascades to refresh_token.
  await pool.query("DELETE FROM users WHERE role = 'reader'")
  await pool.query('DELETE FROM refresh_token')
  await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL')
  testApp = createTestApp(pool)
  app = testApp.app
})

afterAll(() => pool.end())

const register = (email: string, password = PASSWORD, extra: Record<string, unknown> = {}) =>
  request(app)
    .post('/api/auth/register')
    .send({ email, password, passwordConfirm: password, ...extra })

const login = (email: string, password = PASSWORD) => request(app).post('/api/auth/login').send({ email, password })

const refresh = (cookie: string) => request(app).post('/api/auth/refresh').set('Cookie', cookie)

const setCookieHeader = (res: Response): string => {
  const header: unknown = res.headers['set-cookie']
  return Array.isArray(header) ? header.join('\n') : ''
}

/** The "name=value" pair, ready for a Cookie request header. */
const cookieOf = (res: Response): string => setCookieHeader(res).split(';')[0]!

const tokenOf = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1)

const activeTokenCount = async (userId: number): Promise<number> => {
  const result = await pool.query('SELECT 1 FROM refresh_token WHERE user_id = $1 AND NOT revoked', [userId])
  return result.rowCount ?? 0
}

const attemptState = async (email: string) => {
  const result = await pool.query<{ count: number; lockedSeconds: number | null }>(
    `SELECT failed_login_count AS count,
            EXTRACT(EPOCH FROM locked_until - now())::float8 AS "lockedSeconds"
       FROM users WHERE email = $1`,
    [email],
  )
  return result.rows[0]!
}

const failLogins = async (email: string, times: number): Promise<Response[]> => {
  const responses: Response[] = []
  for (let i = 0; i < times; i += 1) {
    responses.push(await login(email, 'Wrong-password1'))
  }
  return responses
}

describe('POST /api/auth/register', () => {
  it('creates a reader and logs them in', async () => {
    const res = await register('  Emilia@Example.COM ')

    expect(res.status).toBe(201)
    expect(res.body.accessToken).toEqual(expect.any(String))
    expect(res.body.user).toEqual({
      id: expect.any(Number),
      nickname: 'Emilia',
      email: 'emilia@example.com',
      role: 'reader',
      avatarUrl: null,
      balance: 0,
      isAuthor: false,
      memberSince: expect.any(String),
    })
    const profiles = await pool.query('SELECT 1 FROM author_profile WHERE user_id = $1', [res.body.user.id])
    expect(profiles.rowCount).toBe(0)
  })

  it('stores only hashes of the password and the refresh token', async () => {
    const res = await register('hash@example.com')
    const { rows } = await pool.query(
      `SELECT u.password_hash AS password, t.token_hash AS token, t.device_info AS device
         FROM users u JOIN refresh_token t ON t.user_id = u.id WHERE u.id = $1`,
      [res.body.user.id],
    )

    expect(rows[0].password).toMatch(/^\$2b\$12\$/)
    const token = tokenOf(cookieOf(res))
    expect(rows[0].token).toBe(createHash('sha256').update(token).digest('hex'))
    expect(JSON.stringify(res.body)).not.toContain(token)
  })

  it('sets the refresh cookie with safe attributes', async () => {
    const cookie = setCookieHeader(await register('cookie@example.com'))

    expect(cookie).toMatch(/^mataink_refresh=[\w-]{43};/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Path=/api/auth')
    expect(cookie).toContain('Max-Age=604800')
    expect(cookie).not.toContain('Secure')
  })

  it('marks the cookie Secure when configured so', async () => {
    app = createTestApp(pool, { config: { cookieSecure: true } }).app
    expect(setCookieHeader(await register('secure@example.com'))).toContain('Secure')
  })

  it('rejects an e-mail that differs only in letter case', async () => {
    await register('reader@example.com')
    const res = await register('READER@Example.com')

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EMAIL_TAKEN')
    expect(res.body.error.fields.email).toBe('Користувач із таким e-mail уже існує')
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  it.each([
    ['shorter than 8 characters', 'Ab12345'],
    ['without a digit', 'abcdefghij'],
    ['without a letter', '1234567890'],
    ['too long', `A1${'x'.repeat(71)}`],
    ['too long in Cyrillic', `1${'ї'.repeat(36)}`],
  ])('rejects a password %s', async (_case, password) => {
    const res = await register('weak@example.com', password)

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(res.body.error.fields.password).toEqual(expect.any(String))
  })

  it('accepts a Cyrillic password with a digit', async () => {
    expect((await register('cyrillic@example.com', 'пароль-2026')).status).toBe(201)
  })

  it('rejects a mismatched confirmation', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'mismatch@example.com', password: PASSWORD, passwordConfirm: `${PASSWORD}!` })

    expect(res.status).toBe(400)
    expect(res.body.error.fields).toEqual({ passwordConfirm: 'Паролі не збігаються' })
  })

  it('reports every invalid field of an empty request', async () => {
    const res = await request(app).post('/api/auth/register')

    expect(res.status).toBe(400)
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['email', 'password', 'passwordConfirm'])
  })

  it.each(['not-an-email', "x' OR '1'='1", `${'a'.repeat(260)}@example.com`])(
    'rejects the invalid e-mail %s',
    async (email) => {
      const res = await register(email)
      expect(res.status).toBe(400)
      expect(res.body.error.fields.email).toEqual(expect.any(String))
    },
  )

  it('ignores a role, balance and nickname sent by the client', async () => {
    const res = await register('sneaky@example.com', PASSWORD, {
      role: 'moderator',
      balance: 100_000,
      nickname: 'Admin',
      isAuthor: true,
    })

    expect(res.body.user).toMatchObject({ role: 'reader', balance: 0, nickname: 'sneaky', isAuthor: false })
    const stored = await pool.query('SELECT role, balance FROM users WHERE id = $1', [res.body.user.id])
    expect(stored.rows[0]).toEqual({ role: 'reader', balance: 0 })
  })

  it('adds a number when the nickname is taken, ignoring letter case', async () => {
    const first = await register('John@a.example.com')
    const second = await register('john@b.example.com')
    const third = await register('JOHN@c.example.com')

    expect([first, second, third].map((res) => res.body.user.nickname)).toEqual(['John', 'john2', 'JOHN3'])
  })

  it("does not take the moderator's nickname", async () => {
    expect((await register('pedro@example.com')).body.user.nickname).toBe('pedro2')
  })

  it('pads a short e-mail name with digits', async () => {
    expect((await register('ab@example.com')).body.user.nickname).toMatch(/^ab\d{4}$/)
  })

  it('creates one account for parallel requests with the same e-mail', async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, () => register('race@example.com')))

    expect(responses.map((res) => res.status).sort()).toEqual([201, 409, 409, 409, 409])
  })

  it('gives parallel registrations with the same name different nicknames', async () => {
    const responses = await Promise.all(Array.from({ length: 5 }, (_, i) => register(`twin@host${i}.example.com`)))

    expect(responses.map((res) => res.status)).toEqual([201, 201, 201, 201, 201])
    expect(new Set(responses.map((res) => res.body.user.nickname)).size).toBe(5)
  })
})

describe('POST /api/auth/login', () => {
  it('logs a reader in, ignoring the letter case of the e-mail', async () => {
    await register('login@example.com')
    const res = await login(' LOGIN@example.com ')

    expect(res.status).toBe(200)
    expect(res.body.user).toMatchObject({ email: 'login@example.com', role: 'reader' })
    expect(cookieOf(res)).toContain('mataink_refresh=')
  })

  it('logs the moderator in with the role from the account', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ ...MODERATOR, role: 'reader' })

    expect(res.status).toBe(200)
    expect(res.body.user).toMatchObject({ nickname: 'Pedro', role: 'moderator', balance: 0, isAuthor: false })
  })

  it('reports isAuthor when an author profile exists', async () => {
    const { body } = await register('author@example.com')
    await pool.query('INSERT INTO author_profile (user_id) VALUES ($1)', [body.user.id])

    expect((await login('author@example.com')).body.user.isAuthor).toBe(true)
  })

  it('answers the same way for an unknown e-mail, a wrong password and a malformed e-mail', async () => {
    await register('known@example.com')
    const responses = [
      await login('unknown@example.com'),
      await login('known@example.com', 'Wrong-password1'),
      await login('not-an-email'),
      await login('known@example.com', 'x'.repeat(200)),
    ]

    for (const res of responses) {
      expect(res.status).toBe(401)
      expect(res.body).toEqual({ error: { code: 'INVALID_CREDENTIALS', message: 'Невірний e-mail або пароль' } })
      expect(res.headers['set-cookie']).toBeUndefined()
    }
  })

  it('does not accept extra characters after a password of the maximum length', async () => {
    const password = `A1${'x'.repeat(70)}`
    await register('long@example.com', password)

    expect((await login('long@example.com', `${password}extra`)).status).toBe(401)
    expect((await login('long@example.com', password)).status).toBe(200)
  })

  it('requires both fields', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: '' })

    expect(res.status).toBe(400)
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['email', 'password'])
  })
})

describe('login lockout', () => {
  it('locks the account for 15 minutes at the fifth failure, even for the right password', async () => {
    await register('lock@example.com')
    const failures = await failLogins('lock@example.com', 5)

    expect(failures.map((res) => res.status)).toEqual([401, 401, 401, 401, 429])
    const locked = await login('lock@example.com')
    expect(locked.status).toBe(429)
    expect(locked.body.error).toEqual({
      code: 'LOGIN_LOCKED',
      message: 'Забагато невдалих спроб входу. Спробуйте через 15 хвилин',
    })

    const state = await attemptState('lock@example.com')
    expect(state.count).toBe(5)
    expect(state.lockedSeconds).toBeGreaterThan(14 * 60)
    expect(state.lockedSeconds).toBeLessThanOrEqual(15 * 60)
  })

  it('does not extend the lock with further attempts', async () => {
    await register('extend@example.com')
    await failLogins('extend@example.com', 5)
    await pool.query("UPDATE users SET locked_until = now() + interval '1 minute' WHERE email = $1", [
      'extend@example.com',
    ])
    await failLogins('extend@example.com', 2)

    expect((await attemptState('extend@example.com')).lockedSeconds).toBeLessThanOrEqual(60)
  })

  it('starts counting again after the lock expires', async () => {
    await register('expired-lock@example.com')
    await failLogins('expired-lock@example.com', 5)
    await pool.query("UPDATE users SET locked_until = now() - interval '1 second' WHERE email = $1", [
      'expired-lock@example.com',
    ])

    expect((await failLogins('expired-lock@example.com', 1))[0]!.status).toBe(401)
    expect(await attemptState('expired-lock@example.com')).toEqual({ count: 1, lockedSeconds: null })
    expect((await login('expired-lock@example.com')).status).toBe(200)
  })

  it('resets the counter after a successful login', async () => {
    await register('reset@example.com')
    await failLogins('reset@example.com', 4)
    expect((await login('reset@example.com')).status).toBe(200)
    expect(await attemptState('reset@example.com')).toEqual({ count: 0, lockedSeconds: null })

    const failures = await failLogins('reset@example.com', 4)
    expect(failures.map((res) => res.status)).toEqual([401, 401, 401, 401])
  })

  it('accepts the right password as the fifth attempt', async () => {
    await register('fifth@example.com')
    await failLogins('fifth@example.com', 4)

    expect((await login('fifth@example.com')).status).toBe(200)
  })

  it('behaves the same for an e-mail without an account', async () => {
    await register('real@example.com')
    const real = await failLogins('real@example.com', 6)
    const unknown = await failLogins('ghost@example.com', 6)

    expect(unknown.map((res) => [res.status, res.body])).toEqual(real.map((res) => [res.status, res.body]))
  })

  it('does not allow more than five guesses in parallel', async () => {
    await register('burst@example.com')
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => login('burst@example.com', 'Wrong-password1')),
    )

    const statuses = responses.map((res) => res.status)
    expect(statuses.filter((status) => status === 401)).toHaveLength(4)
    expect(statuses.filter((status) => status === 429)).toHaveLength(6)
  })

  it('does not lock other accounts', async () => {
    await register('victim@example.com')
    await register('bystander@example.com')
    await failLogins('victim@example.com', 5)

    expect((await login('bystander@example.com')).status).toBe(200)
  })
})

describe('POST /api/auth/refresh', () => {
  it('rotates the refresh token', async () => {
    const registered = await register('rotate@example.com')
    const res = await refresh(cookieOf(registered))

    expect(res.status).toBe(200)
    expect(res.body.accessToken).toEqual(expect.any(String))
    expect(res.body.user).toEqual(registered.body.user)
    expect(cookieOf(res)).not.toBe(cookieOf(registered))
    expect(await activeTokenCount(registered.body.user.id)).toBe(1)
    expect((await refresh(cookieOf(res))).status).toBe(200)
  })

  it('ends all sessions of the user when a revoked token is used again', async () => {
    const first = await register('reuse@example.com')
    const otherDevice = await login('reuse@example.com')
    const bystander = await register('other@example.com')
    const rotated = await refresh(cookieOf(first))

    const reused = await refresh(cookieOf(first))

    expect(reused.status).toBe(401)
    expect(setCookieHeader(reused)).toContain('mataink_refresh=;')
    expect(await activeTokenCount(first.body.user.id)).toBe(0)
    expect((await refresh(cookieOf(rotated))).status).toBe(401)
    expect((await refresh(cookieOf(otherDevice))).status).toBe(401)
    expect((await refresh(cookieOf(bystander))).status).toBe(200)
  })

  it('rejects an expired token without ending other sessions', async () => {
    const first = await register('stale@example.com')
    const second = await login('stale@example.com')
    await pool.query("UPDATE refresh_token SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [
      createHash('sha256').update(tokenOf(cookieOf(first))).digest('hex'),
    ])

    expect((await refresh(cookieOf(first))).status).toBe(401)
    expect((await refresh(cookieOf(second))).status).toBe(200)
  })

  it.each(['', 'mataink_refresh=unknown-token', 'something=else'])('rejects the cookie "%s"', async (cookie) => {
    const res = await refresh(cookie)

    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  })
})

describe('POST /api/auth/logout', () => {
  it('revokes the token and clears the cookie', async () => {
    const registered = await register('bye@example.com')
    const res = await request(app).post('/api/auth/logout').set('Cookie', cookieOf(registered))

    expect(res.status).toBe(204)
    expect(setCookieHeader(res)).toContain('mataink_refresh=;')
    expect(setCookieHeader(res)).toContain('Path=/api/auth')
    expect(await activeTokenCount(registered.body.user.id)).toBe(0)
    expect((await refresh(cookieOf(registered))).status).toBe(401)
  })

  it('succeeds without a cookie', async () => {
    expect((await request(app).post('/api/auth/logout')).status).toBe(204)
  })
})

describe('GET /api/auth/me', () => {
  const me = (authorization?: string) => {
    const req = request(app).get('/api/auth/me')
    return authorization ? req.set('Authorization', authorization) : req
  }

  it('returns the current user for a valid access token', async () => {
    const { body } = await register('me@example.com')
    const res = await me(`Bearer ${body.accessToken}`)

    expect(res.status).toBe(200)
    expect(res.body).toEqual(body.user)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('rejects a request without a valid access token', async () => {
    const registered = await register('no-token@example.com')

    expect((await me()).status).toBe(401)
    expect((await me('Bearer not-a-token')).status).toBe(401)
    expect((await me(`Bearer ${tokenOf(cookieOf(registered))}`)).status).toBe(401)
    expect((await me(`Basic ${registered.body.accessToken}`)).status).toBe(401)
    // The refresh cookie alone is not enough.
    expect((await me().set('Cookie', cookieOf(registered))).status).toBe(401)
  })

  it('rejects the token of a deleted account', async () => {
    const { body } = await register('deleted@example.com')
    await pool.query('DELETE FROM users WHERE id = $1', [body.user.id])

    expect((await me(`Bearer ${body.accessToken}`)).status).toBe(401)
  })
})

describe('rate limiting', () => {
  const rule = { windowMs: 60_000, limit: 2 }

  it.each(['login', 'register', 'refresh'] as const)('limits %s requests', async (name) => {
    app = createTestApp(pool, { rateLimits: { ...NO_RATE_LIMITS, [name]: rule } }).app
    const send = () => request(app).post(`/api/auth/${name}`).send({})

    await send()
    await send()
    const res = await send()

    expect(res.status).toBe(429)
    expect(res.body.error).toEqual({ code: 'RATE_LIMITED', message: 'Забагато запитів. Спробуйте пізніше' })
  })

  const statusesFor = async (trustProxy: false | number): Promise<number[]> => {
    app = createTestApp(pool, { config: { trustProxy }, rateLimits: { ...NO_RATE_LIMITS, login: rule } }).app
    const statuses: number[] = []
    for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) {
      statuses.push((await request(app).post('/api/auth/login').set('X-Forwarded-For', ip).send({})).status)
    }
    return statuses
  }

  it('counts visitors separately behind a trusted proxy', async () => {
    expect(await statusesFor(1)).toEqual([400, 400, 400])
  })

  it('ignores X-Forwarded-For without a trusted proxy', async () => {
    expect(await statusesFor(false)).toEqual([400, 400, 429])
  })
})

describe('errors and logs', () => {
  it('rejects broken JSON without echoing it or exposing a stack trace', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"password": "secret-value-1", ')

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Перевірте введені дані' } })
    expect(testApp.logLines.join('\n')).not.toContain('secret-value-1')
  })

  it('rejects a large body', async () => {
    const res = await login('big@example.com', 'x'.repeat(20_000))
    expect(res.status).toBe(413)
  })

  it('hides the details of an unexpected error', async () => {
    const brokenPool = createTestPool()
    await brokenPool.end()
    const broken = createTestApp(brokenPool)

    const res = await request(broken.app).post('/api/auth/login').send({ email: 'a@b.co', password: PASSWORD })

    expect(res.status).toBe(500)
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Щось пішло не так. Спробуйте пізніше' } })
    expect(broken.logLines.join('\n')).toContain('unhandled_error')
    expect(broken.logLines.join('\n')).not.toContain(PASSWORD)
  })

  it('logs authentication events without e-mails, passwords or tokens', async () => {
    const registered = await register('private-person@example.com')
    await register('private-person@example.com')
    const loggedIn = await login('private-person@example.com')
    await login('nobody-here@example.com')
    await failLogins('private-person@example.com', 5)
    const rotated = await refresh(cookieOf(registered))
    await refresh(cookieOf(registered))
    await request(app).post('/api/auth/logout').set('Cookie', cookieOf(await login(MODERATOR.email, MODERATOR.password)))

    const log = testApp.logLines.join('\n')
    for (const event of [
      'register_success',
      'register_email_taken',
      'login_success',
      'login_failure',
      'login_locked',
      'refresh_token_reuse',
      'logout',
    ]) {
      expect(log).toContain(`"event":"${event}"`)
    }
    const secrets = [
      'private-person',
      'nobody-here',
      MODERATOR.email,
      MODERATOR.password,
      PASSWORD,
      'Wrong-password1',
      registered.body.accessToken as string,
      loggedIn.body.accessToken as string,
      tokenOf(cookieOf(registered)),
      tokenOf(cookieOf(rotated)),
    ]
    for (const secret of secrets) {
      expect(log).not.toContain(secret)
    }
  })
})
