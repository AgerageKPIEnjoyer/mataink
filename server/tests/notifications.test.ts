// /api/notifications (ТЗ 4.1.4-17, 4.1.5) against the real test database.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { NotificationDto } from '@mataink/shared'
import { auth } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'
import { eventBody, sendWebhook } from './webhookClient.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express

beforeEach(async () => {
  await fx.reset()
  ;({ app } = createTestApp(pool, { storage: createFakeStorage() }))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

/** A row with a chosen age, so that the order does not depend on the speed of the test. */
async function insert(userId: number, message: string, minutesAgo: number, isRead = false): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO notification (user_id, type, message, is_read, created_at)
     VALUES ($1, 'payment', $2, $3, now() - make_interval(mins => $4)) RETURNING id`,
    [userId, message, isRead, minutesAgo],
  )
  return rows[0]!.id
}

async function account(role: 'reader' | 'moderator' = 'reader') {
  const id = role === 'moderator' ? await fx.moderatorId() : await fx.createUser()
  return { id, api: auth(app, fx.bearer(id, role)) }
}

type Account = Awaited<ReturnType<typeof account>>

const list = (user: Account, query = '') => user.api.get(`/api/notifications${query}`)
const unread = async (user: Account): Promise<number> =>
  (await user.api.get('/api/notifications/unread-count')).body.unreadCount
const markRead = (user: Account, id: number | string) => user.api.post(`/api/notifications/${id}/read`)
const readAll = (user: Account) => user.api.post('/api/notifications/read-all')
const messages = async (user: Account, query = ''): Promise<string[]> =>
  (await list(user, query)).body.items.map((item: NotificationDto) => item.message)
const readFlags = async (userId: number) => (await fx.notificationsOf(userId)).map((row) => row.isRead)

describe('access', () => {
  it('is refused without signing in, on every route', async () => {
    const owner = await account()
    const id = await insert(owner.id, 'first', 1)
    const routes = [
      ['get', '/api/notifications'],
      ['get', '/api/notifications/unread-count'],
      ['post', `/api/notifications/${id}/read`],
      ['post', '/api/notifications/read-all'],
    ] as const

    for (const [method, path] of routes) {
      const res = await request(app)[method](path)
      expect(res.status).toBe(401)
      expect(res.headers['cache-control']).toBe('no-store')
    }
    expect(await readFlags(owner.id)).toEqual([false])
  })

  it('works for a moderator too', async () => {
    const moderator = await account('moderator')

    expect((await list(moderator)).body).toMatchObject({ items: [], total: 0, unreadCount: 0 })
    expect(await unread(moderator)).toBe(0)
  })

  it('never lets an answer be cached', async () => {
    const user = await account()
    const id = await insert(user.id, 'first', 1)

    for (const res of [
      await list(user),
      await user.api.get('/api/notifications/unread-count'),
      await markRead(user, id),
      await readAll(user),
    ]) {
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
    }
  })
})

describe('the list', () => {
  it('is empty for a new account', async () => {
    const res = await list(await account())

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0, totalPages: 0, unreadCount: 0 })
  })

  it('has the newest first; of the same moment, the later row first', async () => {
    const user = await account()
    await insert(user.id, 'oldest', 30)
    await insert(user.id, 'newest', 1, true)
    await pool.query(
      `INSERT INTO notification (user_id, type, message, created_at)
       VALUES ($1, 'moderation', 'same A', now() - interval '10 minutes'),
              ($1, 'moderation', 'same B', now() - interval '10 minutes')`,
      [user.id],
    )

    expect(await messages(user)).toEqual(['newest', 'same B', 'same A', 'oldest'])
  })

  it('returns the fields of a notification and nothing else', async () => {
    const user = await account()
    const id = await insert(user.id, 'two\nlines', 1)

    const [item] = (await list(user)).body.items

    expect(item).toEqual({ id, type: 'payment', message: 'two\nlines', isRead: false, createdAt: expect.any(String) })
    expect(new Date(item.createdAt).toISOString()).toBe(item.createdAt)
  })

  it('has 20 per page, with the totals of all pages', async () => {
    const user = await account()
    for (let n = 1; n <= 25; n += 1) {
      await insert(user.id, `n${n}`, n, n <= 3)
    }

    const first = (await list(user)).body
    const second = (await list(user, '?page=2')).body
    const beyond = (await list(user, '?page=3')).body

    expect(first.items).toHaveLength(20)
    expect(first.items[0].message).toBe('n1')
    expect(first).toMatchObject({ page: 1, total: 25, totalPages: 2, unreadCount: 22 })
    expect(second.items.map((item: NotificationDto) => item.message)).toEqual(['n21', 'n22', 'n23', 'n24', 'n25'])
    expect(second).toMatchObject({ page: 2, total: 25, unreadCount: 22 })
    expect(beyond).toMatchObject({ items: [], total: 25 })
  })

  it.each(['0', '-1', '1.5', 'abc', '10001'])('refuses page=%s', async (page) => {
    const res = await list(await account(), `?page=${page}`)

    expect(res.status).toBe(400)
    expect(res.body.error.fields.page).toBeDefined()
  })
})

describe('each user has only their own', () => {
  it('in the list, in the counter and in "read all"', async () => {
    const mine = await account()
    const other = await account()
    await insert(mine.id, 'mine', 2)
    await insert(other.id, 'theirs 1', 1)
    await insert(other.id, 'theirs 2', 3)

    expect(await messages(mine)).toEqual(['mine'])
    expect(await unread(mine)).toBe(1)
    expect((await readAll(mine)).body).toEqual({ unreadCount: 0 })
    expect(await readFlags(mine.id)).toEqual([true])
    expect(await readFlags(other.id)).toEqual([false, false])
    expect(await unread(other)).toBe(2)
  })

  it("answers another user's notification like a missing one and leaves it unread", async () => {
    const mine = await account()
    const other = await account()
    const theirs = await insert(other.id, 'theirs', 1)

    for (const id of [theirs, 999_999, 'abc', '0', '99999999999']) {
      const res = await markRead(mine, id)
      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('NOT_FOUND')
    }
    expect(await readFlags(other.id)).toEqual([false])
  })
})

describe('marking as read', () => {
  it('changes one notification and can be repeated', async () => {
    const user = await account()
    const first = await insert(user.id, 'first', 2)
    await insert(user.id, 'second', 1)
    expect(await unread(user)).toBe(2)

    const once = await markRead(user, first)
    const again = await markRead(user, first)

    expect([once.status, again.status]).toEqual([200, 200])
    expect(once.body).toEqual({ unreadCount: 1 })
    expect(again.body).toEqual({ unreadCount: 1 })
    expect((await list(user)).body.items.map((item: NotificationDto) => item.isRead)).toEqual([false, true])
  })

  it('"read all" can be repeated, also with nothing to read', async () => {
    const user = await account()
    await insert(user.id, 'first', 1)

    expect((await readAll(user)).body).toEqual({ unreadCount: 0 })
    expect((await readAll(user)).body).toEqual({ unreadCount: 0 })
    expect(await readFlags(user.id)).toEqual([true])
  })
})

describe('from the event to the counter', () => {
  it.each([
    ['succeeded', 'Баланс поповнено на 100 монет'],
    ['failed', 'Не вдалося поповнити баланс на 100 монет: оплату відхилено'],
  ] as const)('a %s payment', async (outcome, message) => {
    const user = await account()
    const payment = await fx.createPendingTopUp(user.id, 100)
    expect(await unread(user)).toBe(0)

    expect((await sendWebhook(app, eventBody(payment.providerPaymentId, outcome))).status).toBe(200)

    expect(await unread(user)).toBe(1)
    expect((await list(user)).body.items).toMatchObject([{ type: 'payment', message, isRead: false }])
  })

  it('a moderation verdict reaches the author, with the comment', async () => {
    const authorId = await fx.createAuthor()
    const author = { id: authorId, api: auth(app, fx.bearer(authorId)) }
    const moderator = await account('moderator')
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft', genres: [GENRE.noir] })
    const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'on_moderation', pages: 1 })

    const verdict = await moderator.api
      .post(`/api/moderation/episodes/${episodeId}/verdict`)
      .send({ verdict: 'return', comment: 'Перемалюйте обкладинку' })

    expect(verdict.status).toBe(200)
    expect(await unread(author)).toBe(1)
    expect(await unread(moderator)).toBe(0)
    const [item] = (await list(author)).body.items
    expect(item).toMatchObject({ type: 'moderation', isRead: false })
    expect(item.message).toContain('повернено на доопрацювання\nКоментар модератора: Перемалюйте обкладинку')
  })
})
