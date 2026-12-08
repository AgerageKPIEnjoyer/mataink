// Profile settings (ТЗ 4.1.2-03 .. 4.1.2-05) against the real test database, with an in-memory storage.
import type { Express } from 'express'
import request from 'supertest'
import type { Response } from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFakeStorage } from './fakeStorage.js'
import type { FakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { jpeg, png, webp } from './images.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'

const PASSWORD = 'Passw0rdOk'
const NEW_PASSWORD = 'Another1Secret'
const MB = 1024 * 1024
const LOCKED = { code: 'ATTEMPTS_LOCKED', message: 'Забагато невдалих спроб. Спробуйте через 15 хвилин' }

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let storage: FakeStorage
let logLines: string[]

beforeEach(async () => {
  await fx.reset()
  await pool.query('DELETE FROM refresh_token')
  await pool.query("UPDATE users SET avatar_url = NULL WHERE role = 'moderator'")
  storage = createFakeStorage()
  ;({ app, logLines } = createTestApp(pool, { storage }))
})

afterAll(() => pool.end())

const cookieOf = (res: Response): string => {
  const header: unknown = res.headers['set-cookie']
  return Array.isArray(header) ? String(header[0]).split(';')[0]! : ''
}

interface Account {
  id: number
  token: string
  cookie: string
  email: string
}

const toAccount = (res: Response): Account => ({
  id: res.body.user.id,
  token: `Bearer ${res.body.accessToken}`,
  cookie: cookieOf(res),
  email: res.body.user.email,
})

async function register(email: string): Promise<Account> {
  const res = await request(app).post('/api/auth/register').send({ email, password: PASSWORD, passwordConfirm: PASSWORD })
  expect(res.status).toBe(201)
  return toAccount(res)
}

const login = (email: string, password = PASSWORD) => request(app).post('/api/auth/login').send({ email, password })
const refresh = (cookie: string) => request(app).post('/api/auth/refresh').set('Cookie', cookie)
const me = (account: Account) => request(app).get('/api/auth/me').set('Authorization', account.token)
const patch = (account: Account, body: object) =>
  request(app).patch('/api/profile').set('Authorization', account.token).send(body)
const changePassword = (account: Account, body: object = {}) =>
  request(app)
    .post('/api/auth/password')
    .set('Authorization', account.token)
    .set('Cookie', account.cookie)
    .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, newPasswordConfirm: NEW_PASSWORD, ...body })
const upload = (account: Account, bytes: Buffer, filename = 'me.png', field = 'avatar') =>
  request(app).put('/api/profile/avatar').set('Authorization', account.token).attach(field, bytes, filename)
const removeAvatar = (account: Account) =>
  request(app).delete('/api/profile/avatar').set('Authorization', account.token)

const storedUser = async (id: number) => {
  const { rows } = await pool.query<{
    email: string
    nickname: string
    avatar: string | null
    hash: string
    failed: number
  }>(
    `SELECT email, nickname, avatar_url AS avatar, password_hash AS hash, failed_login_count AS failed
       FROM users WHERE id = $1`,
    [id],
  )
  return rows[0]!
}

describe('the current user', () => {
  it('has the profile data and the registration time, and no password hash', async () => {
    const user = await register('emilia@example.com')
    const res = await me(user)

    expect(res.body).toMatchObject({ nickname: 'emilia', email: 'emilia@example.com', avatarUrl: null })
    expect(Math.abs(Date.parse(res.body.memberSince) - Date.now())).toBeLessThan(60_000)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(JSON.stringify(res.body)).not.toContain('$2b$')
  })
})

describe('PATCH /api/profile: nickname', () => {
  it('changes the nickname and answers with the updated user', async () => {
    const user = await register('nick@example.com')
    const res = await patch(user, { nickname: '  Нова_Назва.1 ' })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id: user.id, nickname: 'Нова_Назва.1', email: 'nick@example.com' })
    expect((await me(user)).body.nickname).toBe('Нова_Назва.1')
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it.each(['', 'ab', 'a'.repeat(31), 'two words', 'smile😀', '<b>x</b>', 'Мар’яна'])(
    'refuses the nickname "%s"',
    async (nickname) => {
      const user = await register('rules@example.com')
      const res = await patch(user, { nickname })

      expect(res.status).toBe(400)
      expect(res.body.error.fields.nickname).toEqual(expect.any(String))
      expect((await storedUser(user.id)).nickname).toBe('rules')
    },
  )

  it('refuses a name that differs from a taken one only in letter case', async () => {
    await register('Taken@example.com')
    const user = await register('other@example.com')
    const res = await patch(user, { nickname: 'tAKEN' })

    expect(res.status).toBe(409)
    expect(res.body.error).toEqual({
      code: 'NICKNAME_TAKEN',
      message: 'Цей нікнейм уже зайнятий',
      fields: { nickname: 'Цей нікнейм уже зайнятий' },
    })
    expect((await storedUser(user.id)).nickname).toBe('other')
  })

  it('treats the unchanged value as nothing to do, and allows another letter case of the own name', async () => {
    const user = await register('same@example.com')

    expect((await patch(user, { nickname: 'same' })).status).toBe(200)
    expect((await patch(user, {})).status).toBe(200)
    expect(logLines.join('\n')).not.toContain('profile_updated')

    expect((await patch(user, { nickname: 'Same' })).body.nickname).toBe('Same')
  })

  it('never changes the role or the balance', async () => {
    const user = await register('sneaky@example.com')
    const res = await patch(user, { nickname: 'sneaky2', role: 'moderator', balance: 1000, avatarUrl: 'covers/x' })

    expect(res.body).toMatchObject({ role: 'reader', balance: 0, avatarUrl: null })
  })
})

describe('PATCH /api/profile: e-mail', () => {
  it('stores the new address in lower case; it is what logs in from now on', async () => {
    const user = await register('before@example.com')
    const res = await patch(user, { email: ' After@Example.COM ', currentPassword: PASSWORD })

    expect(res.status).toBe(200)
    expect(res.body.email).toBe('after@example.com')
    expect((await login('after@example.com')).status).toBe(200)
    expect((await login('before@example.com')).status).toBe(401)
  })

  it('refuses a malformed address', async () => {
    const user = await register('bad@example.com')
    const res = await patch(user, { email: 'not-an-address', currentPassword: PASSWORD })

    expect(res.status).toBe(400)
    expect(res.body.error.fields.email).toBe('Введіть коректну адресу e-mail')
  })

  it('needs no password when only the letter case differs', async () => {
    const user = await register('case@example.com')
    const res = await patch(user, { email: 'CASE@example.com' })

    expect(res.status).toBe(200)
    expect(res.body.email).toBe('case@example.com')
  })

  it('asks for the current password without counting an attempt', async () => {
    const user = await register('ask@example.com')
    for (const body of [{ email: 'new@example.com' }, { email: 'new@example.com', currentPassword: '' }]) {
      const res = await patch(user, body)
      expect(res.status).toBe(400)
      expect(res.body.error.fields.currentPassword).toBe('Введіть поточний пароль')
    }
    expect(await storedUser(user.id)).toMatchObject({ email: 'ask@example.com', failed: 0 })
  })

  it('changes nothing with a wrong password, not even the nickname of the same request', async () => {
    const user = await register('wrong@example.com')
    const res = await patch(user, { nickname: 'renamed', email: 'new@example.com', currentPassword: 'Wrong1password' })

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('INVALID_CURRENT_PASSWORD')
    expect(res.body.error.fields.currentPassword).toBe('Невірний поточний пароль')
    expect(await storedUser(user.id)).toMatchObject({ email: 'wrong@example.com', nickname: 'wrong', failed: 1 })
  })

  it('refuses an address of another account in any letter case, after the password was checked', async () => {
    await register('busy@example.com')
    const user = await register('mine@example.com')

    const unchecked = await patch(user, { email: 'BUSY@example.com', currentPassword: 'Wrong1password' })
    expect(unchecked.body.error.code).toBe('INVALID_CURRENT_PASSWORD')

    const res = await patch(user, { nickname: 'renamed', email: 'BUSY@example.com', currentPassword: PASSWORD })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EMAIL_TAKEN')
    expect(res.body.error.fields.email).toBe('Користувач із таким e-mail уже існує')
    expect(await storedUser(user.id)).toMatchObject({ email: 'mine@example.com', nickname: 'mine' })
  })

  it('counts wrong passwords toward the lock', async () => {
    const user = await register('guess@example.com')
    const statuses: number[] = []
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await patch(user, { email: 'new@example.com', currentPassword: 'Wrong1password' })).status)
    }

    expect(statuses).toEqual([400, 400, 400, 400, 429])
    expect((await login(user.email)).status).toBe(429)
  })
})

describe('POST /api/auth/password', () => {
  it('changes the password: only the new one logs in, hashed with the cost of the registration', async () => {
    const user = await register('change@example.com')
    const res = await changePassword(user)

    expect(res.status).toBe(204)
    expect((await storedUser(user.id)).hash).toMatch(/^\$2b\$12\$/)
    expect((await login(user.email)).status).toBe(401)
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200)
  })

  it.each([
    ['Ab1', 'Пароль має містити щонайменше 8 символів'],
    ['onlyletters', 'Пароль має містити принаймні одну літеру та одну цифру'],
    ['12345678', 'Пароль має містити принаймні одну літеру та одну цифру'],
    [`Aa1${'x'.repeat(70)}`, 'Пароль занадто довгий'],
    [`Я1${'ї'.repeat(36)}`, 'Пароль занадто довгий'],
  ])('refuses the new password "%s"', async (newPassword, message) => {
    const user = await register('weak@example.com')
    const res = await changePassword(user, { newPassword, newPasswordConfirm: newPassword })

    expect(res.status).toBe(400)
    expect(res.body.error.fields.newPassword).toBe(message)
    expect((await login(user.email)).status).toBe(200)
  })

  it('refuses a confirmation that differs and a missing current password', async () => {
    const user = await register('confirm@example.com')
    const res = await changePassword(user, { currentPassword: '', newPasswordConfirm: 'Different1x' })

    expect(res.status).toBe(400)
    expect(res.body.error.fields).toEqual({
      currentPassword: 'Введіть поточний пароль',
      newPasswordConfirm: 'Паролі не збігаються',
    })
  })

  it('counts a wrong current password toward the login lock and says no more than that', async () => {
    const user = await register('lock@example.com')
    const responses: Response[] = []
    for (let i = 0; i < 5; i += 1) {
      responses.push(await changePassword(user, { currentPassword: 'Wrong1password' }))
    }

    expect(responses.map((res) => res.status)).toEqual([400, 400, 400, 400, 429])
    expect(responses[0]!.body.error).toEqual({
      code: 'INVALID_CURRENT_PASSWORD',
      message: 'Невірний поточний пароль',
      fields: { currentPassword: 'Невірний поточний пароль' },
    })
    expect(responses[4]!.body.error).toEqual(LOCKED)
    // Locked: even the right password is not looked at, here and at the login, which keeps its own words.
    expect((await changePassword(user)).body.error).toEqual(LOCKED)
    const locked = await login(user.email)
    expect(locked.status).toBe(429)
    expect(locked.body.error.message).toBe('Забагато невдалих спроб входу. Спробуйте через 15 хвилин')
  })

  it('adds to the failures of the login, and the right password starts the count again', async () => {
    const user = await register('shared@example.com')
    for (let i = 0; i < 4; i += 1) await login(user.email, 'Wrong1password')
    expect((await changePassword(user, { currentPassword: 'Wrong1password' })).status).toBe(429)

    await pool.query('UPDATE users SET locked_until = now() - interval \'1 second\' WHERE id = $1', [user.id])
    expect((await changePassword(user)).status).toBe(204)
    expect((await storedUser(user.id)).failed).toBe(0)
  })

  it('ends the other sessions and keeps this one, also after the other device tries again', async () => {
    const user = await register('sessions@example.com')
    const other = toAccount(await login(user.email))

    expect((await changePassword(user)).status).toBe(204)

    expect((await refresh(other.cookie)).status).toBe(401)
    // A revoked token that came back would have ended every session, this one included.
    const mine = await refresh(user.cookie)
    expect(mine.status).toBe(200)
    expect((await refresh(cookieOf(mine))).status).toBe(200)
  })

  it('still treats an already used token of this session as stolen', async () => {
    const user = await register('theft@example.com')
    const rotated = await refresh(user.cookie)
    const current = { ...user, cookie: cookieOf(rotated) }
    expect((await changePassword(current)).status).toBe(204)

    expect((await refresh(user.cookie)).status).toBe(401)
    expect((await refresh(current.cookie)).status).toBe(401)
  })

  it('ends every session when the request has no refresh cookie', async () => {
    const user = await register('nocookie@example.com')
    expect((await changePassword({ ...user, cookie: '' })).status).toBe(204)
    expect((await refresh(user.cookie)).status).toBe(401)
  })

  it('does not touch the sessions of other users', async () => {
    const bystander = await register('bystander@example.com')
    const user = await register('actor@example.com')
    await changePassword(user)

    expect((await refresh(bystander.cookie)).status).toBe(200)
  })
})

describe('avatar', () => {
  const keyOf = async (id: number) => (await storedUser(id)).avatar

  it.each([
    ['PNG', png(200, 200), 'image/png'],
    ['JPEG', jpeg(200, 200), 'image/jpeg'],
    ['WebP', webp(200, 200), 'image/webp'],
  ])('stores a %s under a key of the server and answers with a signed link only', async (_name, bytes, type) => {
    const user = await register('pic@example.com')
    const res = await upload(user, bytes, '../../evil name.exe')

    expect(res.status).toBe(200)
    const key = (await keyOf(user.id))!
    expect(key).toMatch(new RegExp(`^avatars/${user.id}/[0-9a-f-]{36}$`))
    expect(storage.objects.get(key)?.contentType).toBe(type)

    const url = new URL(res.body.avatarUrl)
    expect(url.pathname.endsWith(`/${key}`)).toBe(true)
    expect(url.searchParams.get('X-Amz-Signature')).toEqual(expect.any(String))
    expect(Number(url.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(900)
    // The key appears only inside the link.
    expect(Object.values(res.body)).not.toContain(key)
    expect((await me(user)).body.avatarUrl).toContain('X-Amz-Signature')
    // The same link in every other answer that carries the user.
    expect((await login(user.email)).body.user.avatarUrl).toContain(key)
    expect((await refresh(user.cookie)).body.user.avatarUrl).toContain(key)
  })

  it.each([
    ['a text file named .png', Buffer.from('not a picture'), 415, 'UNSUPPORTED_FILE'],
    ['an archive', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), 415, 'UNSUPPORTED_FILE'],
    ['a picture wider than 2400 px', png(2401, 100), 400, 'INVALID_FILE'],
    ['a file over 2 MB', png(100, 100, 2 * MB + 1), 413, 'PAYLOAD_TOO_LARGE'],
  ])('refuses %s and stores nothing', async (_name, bytes, status, code) => {
    const user = await register('refused@example.com')
    const res = await upload(user, bytes)

    expect(res.status).toBe(status)
    expect(res.body.error.code).toBe(code)
    expect(storage.keys()).toEqual([])
    expect(await keyOf(user.id)).toBeNull()
  })

  it('accepts exactly 2 MB and 2400 px', async () => {
    const user = await register('limit@example.com')
    expect((await upload(user, png(2400, 100, 2 * MB))).status).toBe(200)
  })

  it('refuses a request without the file and with an unknown field', async () => {
    const user = await register('form@example.com')

    expect((await upload(user, png(), 'a.png', 'cover')).status).toBe(400)
    const empty = await request(app)
      .put('/api/profile/avatar')
      .set('Authorization', user.token)
      .field('key', 'covers/x')
    expect(empty.status).toBe(400)
    expect(storage.keys()).toEqual([])
  })

  it('replaces the picture and deletes the old object', async () => {
    const user = await register('replace@example.com')
    await upload(user, png())
    const first = (await keyOf(user.id))!
    await upload(user, jpeg())

    expect(await keyOf(user.id)).not.toBe(first)
    expect(storage.keys()).toEqual([await keyOf(user.id)])
  })

  it('removes the picture; removing nothing is fine', async () => {
    const user = await register('remove@example.com')
    await upload(user, png())

    const res = await removeAvatar(user)
    expect(res.status).toBe(200)
    expect(res.body.avatarUrl).toBeNull()
    expect(storage.keys()).toEqual([])
    expect((await removeAvatar(user)).status).toBe(200)
  })

  it('keeps an old object that another row refers to', async () => {
    const other = await register('sharer@example.com')
    const user = await register('shares@example.com')
    await storage.putObject('covers/shared', png(), 'image/png')
    await pool.query("UPDATE users SET avatar_url = 'covers/shared' WHERE id = ANY($1)", [[user.id, other.id]])

    expect((await upload(user, png())).status).toBe(200)
    expect(storage.keys()).toContain('covers/shared')

    // The last reference goes: now the object goes too.
    expect((await removeAvatar(other)).status).toBe(200)
    expect(storage.keys()).not.toContain('covers/shared')
  })

  it('keeps the old picture when the new one cannot be stored', async () => {
    const user = await register('down@example.com')
    await upload(user, png())
    const first = await keyOf(user.id)
    storage.failAllPuts()

    expect((await upload(user, jpeg())).status).toBe(500)
    expect(await keyOf(user.id)).toBe(first)
    expect(storage.keys()).toEqual([first])
  })

  it('succeeds when only the deletion of the old object fails, and logs that', async () => {
    const user = await register('leftover@example.com')
    await upload(user, png())
    storage.failNextDelete()

    expect((await upload(user, jpeg())).status).toBe(200)
    expect(logLines.join('\n')).toContain('storage_cleanup_failed')
  })
})

describe('access', () => {
  it.each([
    ['patch', '/api/profile'],
    ['put', '/api/profile/avatar'],
    ['delete', '/api/profile/avatar'],
    ['post', '/api/auth/password'],
  ] as const)('answers a guest with 401: %s %s', async (method, path) => {
    const res = await request(app)[method](path)

    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  })

  it('is open to a moderator too', async () => {
    const moderator = toAccount(await login('moderator@mataink.local', 'Moderator2026'))

    expect((await patch(moderator, {})).status).toBe(200)
    expect((await upload(moderator, png())).body.avatarUrl).toContain('avatars/')
    expect((await removeAvatar(moderator)).body.avatarUrl).toBeNull()
  })
})

describe('rate limits', () => {
  const once = { windowMs: 60_000, limit: 1 }

  it('limits the account changes per user, the password change included', async () => {
    ;({ app } = createTestApp(pool, { storage, rateLimits: { ...NO_RATE_LIMITS, account: once } }))
    const user = await register('limited@example.com')

    expect((await patch(user, {})).status).toBe(200)
    expect((await changePassword(user)).status).toBe(429)
    expect((await patch(user, {})).body.error.code).toBe('RATE_LIMITED')
    expect((await patch(await register('free@example.com'), {})).status).toBe(200)
  })

  it('limits the avatar changes', async () => {
    ;({ app } = createTestApp(pool, { storage, rateLimits: { ...NO_RATE_LIMITS, write: once } }))
    const user = await register('avatars@example.com')

    expect((await removeAvatar(user)).status).toBe(200)
    expect((await upload(user, png())).status).toBe(429)
    expect(storage.keys()).toEqual([])
  })
})

describe('logs', () => {
  it('records the events with ids only', async () => {
    const user = await register('private.person@example.com')
    await patch(user, { nickname: 'secretive' })
    await patch(user, { email: 'new.private@example.com', currentPassword: 'Wrong1password' })
    await patch(user, { email: 'new.private@example.com', currentPassword: PASSWORD })
    await upload(user, png())
    await upload(user, Buffer.from('text'))
    await removeAvatar(user)
    await changePassword(user)

    const log = logLines.join('\n')
    for (const event of [
      'profile_updated',
      'password_check_failure',
      'upload_accepted',
      'upload_rejected',
      'avatar_removed',
      'password_changed',
    ]) {
      expect(log).toContain(event)
    }
    const secrets = [
      'private.person',
      'new.private',
      'secretive',
      PASSWORD,
      NEW_PASSWORD,
      'Wrong1password',
      '$2b$',
      user.token.slice('Bearer '.length),
      user.cookie.split('=')[1]!,
      'X-Amz-',
    ]
    for (const secret of secrets) {
      expect(log).not.toContain(secret)
    }
  })
})
