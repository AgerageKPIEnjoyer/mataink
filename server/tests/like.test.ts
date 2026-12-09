// Liking an episode (ТЗ 4.1.5-08): PUT and DELETE /api/comics/:comicId/episodes/:number/like, and what the episode list
// and the reader page say about it.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { LIKE_MESSAGES } from '@mataink/shared'
import { auth } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import type { NewEpisode } from './fixtures.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let ownerId: number
let readerId: number

beforeEach(async () => {
  await fx.reset()
  ownerId = await fx.createAuthor()
  readerId = await fx.createUser()
  app = createTestApp(pool).app
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const comic = (extra: { status?: 'draft' | 'published'; isHidden?: boolean } = {}) =>
  fx.createComic({ ownerId, genres: [GENRE.noir], ...extra })

/** A comic with one episode; free unless a price is given. */
async function episode(extra: Partial<NewEpisode> = {}, comicExtra: { status?: 'draft' | 'published'; isHidden?: boolean } = {}) {
  const comicId = await comic(comicExtra)
  const episodeId = await fx.createEpisode({ comicId, number: 1, ...extra })
  return { comicId, episodeId }
}

const as = (authorization?: string) => {
  const withAuth = (req: request.Test) => (authorization === undefined ? req : req.set('Authorization', authorization))
  const path = (comicId: number | string, number: number | string) => `/api/comics/${comicId}/episodes/${number}`
  return {
    like: (comicId: number | string, number: number | string = 1) => withAuth(request(app).put(`${path(comicId, number)}/like`)),
    unlike: (comicId: number | string, number: number | string = 1) =>
      withAuth(request(app).delete(`${path(comicId, number)}/like`)),
    read: (comicId: number | string, number: number | string = 1) => withAuth(request(app).get(path(comicId, number))),
    episodes: (comicId: number) => withAuth(request(app).get(`/api/comics/${comicId}/episodes`)),
  }
}

const reader = (userId: number) => as(fx.bearer(userId))
const moderator = async () => as(fx.bearer(await fx.moderatorId(), 'moderator'))

const likeRow = async (userId: number, episodeId: number) =>
  (
    await pool.query<{ liked: boolean; purchasedAt: Date | null; pricePaid: number | null }>(
      `SELECT is_liked AS liked, purchased_at AS "purchasedAt", price_paid AS "pricePaid"
         FROM reader_episode WHERE user_id = $1 AND episode_id = $2`,
      [userId, episodeId],
    )
  ).rows[0]

const rowCount = async (episodeId: number) =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM reader_episode WHERE episode_id = $1', [episodeId]))
    .rows[0]!.n

const likesIn = async (episodeId: number) =>
  (
    await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM reader_episode WHERE episode_id = $1 AND is_liked', [
      episodeId,
    ])
  ).rows[0]!.n

const hideEpisode = (episodeId: number) => pool.query('UPDATE episode SET is_hidden = true WHERE id = $1', [episodeId])
const hideComic = (comicId: number) => pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])

describe('liking an episode', () => {
  it('stores the like and answers with the new numbers', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(await fx.createUser(), episodeId)

    const res = await reader(readerId).like(comicId)

    expect([res.status, res.body]).toEqual([200, { liked: true, likesCount: 2 }])
    expect((await likeRow(readerId, episodeId))?.liked).toBe(true)
  })

  it('counts a repeated like once', async () => {
    const { comicId, episodeId } = await episode()

    const first = await reader(readerId).like(comicId)
    const again = await reader(readerId).like(comicId)

    expect(again.body).toEqual(first.body)
    expect(first.body).toEqual({ liked: true, likesCount: 1 })
    expect(await rowCount(episodeId)).toBe(1)
  })

  it('works for an episode that has just been released by its publication time', async () => {
    const { comicId } = await episode({ status: 'approved', publishAt: new Date(Date.now() - 60_000).toISOString() })

    expect((await reader(readerId).like(comicId)).status).toBe(200)
  })

  it('lets an author like the episode of somebody else', async () => {
    const { comicId } = await episode()

    const res = await reader(await fx.createAuthor()).like(comicId)

    expect([res.status, res.body.liked]).toEqual([200, true])
  })

  it('is refused for a guest (401)', async () => {
    const { comicId, episodeId } = await episode()

    const res = await as().like(comicId)

    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHORIZED'])
    expect(await rowCount(episodeId)).toBe(0)
  })

  it('is refused for a moderator (403), also when the episode does not exist', async () => {
    const { comicId, episodeId } = await episode()
    const mod = await moderator()

    const real = await mod.like(comicId)
    const missing = await mod.like(999_999, 9)

    expect([real.status, real.body.error.code]).toEqual([403, 'FORBIDDEN'])
    expect(missing.status).toBe(403)
    expect(await rowCount(episodeId)).toBe(0)
  })

  it('is refused for the author of the comic (403) and stores nothing', async () => {
    const { comicId, episodeId } = await episode()

    const res = await reader(ownerId).like(comicId)

    expect([res.status, res.body.error.code, res.body.error.message]).toEqual([403, 'FORBIDDEN', LIKE_MESSAGES.ownEpisode])
    expect(await rowCount(episodeId)).toBe(0)
  })

  it('is refused for a paid episode that the reader has not bought (403, with a clear message)', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })

    const res = await reader(readerId).like(comicId)

    expect([res.status, res.body.error.code, res.body.error.message]).toEqual([
      403,
      'FORBIDDEN',
      LIKE_MESSAGES.purchaseRequired,
    ])
    expect(await rowCount(episodeId)).toBe(0)
  })

  it('is possible for a paid episode once it is bought, and the purchase is not touched', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })
    await fx.purchase(readerId, episodeId)
    const before = await likeRow(readerId, episodeId)

    const res = await reader(readerId).like(comicId)

    expect([res.status, res.body]).toEqual([200, { liked: true, likesCount: 1 }])
    expect(await likeRow(readerId, episodeId)).toEqual({ ...before, liked: true })
  })

  it.each([
    ['a draft', { status: 'draft' as const }],
    ['on moderation', { status: 'on_moderation' as const }],
    ['returned', { status: 'returned' as const }],
    ['rejected', { status: 'rejected' as const }],
    ['approved but not yet released', { status: 'approved' as const, publishAt: new Date(Date.now() + 3_600_000).toISOString() }],
    ['hidden by the author and not bought', { isHidden: true }],
  ])('is a 404 for an episode that is %s, whoever asks', async (_name, extra) => {
    const { comicId, episodeId } = await episode(extra)

    for (const userId of [readerId, ownerId]) {
      const res = await reader(userId).like(comicId)
      expect([res.status, res.body.error.code]).toEqual([404, 'NOT_FOUND'])
    }
    expect(await rowCount(episodeId)).toBe(0)
  })

  it('is a 404 for a draft comic, a hidden comic, a missing episode or comic, and bad ids', async () => {
    const draft = await episode({}, { status: 'draft' })
    const hidden = await episode({}, { isHidden: true })
    const visible = await episode()

    const cases: [number | string, number | string][] = [
      [draft.comicId, 1],
      [hidden.comicId, 1],
      [visible.comicId, 2],
      [999_999, 1],
      ['abc', 1],
      [visible.comicId, 'abc'],
      [visible.comicId, 0],
      [visible.comicId, -1],
      [visible.comicId, '1.5'],
    ]
    for (const [comicId, number] of cases) {
      const res = await reader(readerId).like(comicId, number)
      expect([comicId, number, res.status]).toEqual([comicId, number, 404])
    }
    expect(await rowCount(draft.episodeId)).toBe(0)
    expect(await rowCount(hidden.episodeId)).toBe(0)
  })

  it('stays possible for a buyer after the author hid the episode, and a 404 for anybody else', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })
    await fx.purchase(readerId, episodeId)
    await hideEpisode(episodeId)

    const buyer = await reader(readerId).like(comicId)
    const other = await reader(await fx.createUser()).like(comicId)

    expect([buyer.status, buyer.body]).toEqual([200, { liked: true, likesCount: 1 }])
    expect(other.status).toBe(404)
  })

  it('stays possible for a buyer after the whole comic was hidden, but not for a free episode nobody bought', async () => {
    const comicId = await comic()
    const paid = await fx.createEpisode({ comicId, number: 1, price: 10 })
    await fx.createEpisode({ comicId, number: 2 })
    await fx.purchase(readerId, paid)
    await hideComic(comicId)

    const bought = await reader(readerId).like(comicId, 1)
    const free = await reader(readerId).like(comicId, 2)

    expect([bought.status, free.status]).toEqual([200, 404])
  })

  it('keeps one row when the same reader sends many requests at once', async () => {
    const { comicId, episodeId } = await episode()

    const results = await Promise.all(Array.from({ length: 10 }, () => reader(readerId).like(comicId)))

    expect(results.map((res) => res.status)).toEqual(Array(10).fill(200))
    expect(await rowCount(episodeId)).toBe(1)
    expect(await likesIn(episodeId)).toBe(1)
  })

  it('keeps the count right when several readers like at once', async () => {
    const { comicId, episodeId } = await episode()
    const readers = await Promise.all([1, 2, 3, 4, 5].map(() => fx.createUser()))

    await Promise.all(readers.map((userId) => reader(userId).like(comicId)))

    expect(await likesIn(episodeId)).toBe(5)
    expect((await as().episodes(comicId)).body.items[0].likesCount).toBe(5)
  })
})

describe('removing a like', () => {
  it('clears it and answers with the new numbers; the row stays', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(await fx.createUser(), episodeId)
    await reader(readerId).like(comicId)

    const res = await reader(readerId).unlike(comicId)

    expect([res.status, res.body]).toEqual([200, { liked: false, likesCount: 1 }])
    expect(await likeRow(readerId, episodeId)).toMatchObject({ liked: false })
  })

  it('succeeds again, and when there was nothing to remove from a visible episode', async () => {
    const { comicId } = await episode()
    await reader(readerId).like(comicId)

    const first = await reader(readerId).unlike(comicId)
    const second = await reader(readerId).unlike(comicId)
    const never = await reader(await fx.createUser()).unlike(comicId)

    for (const res of [first, second, never]) {
      expect([res.status, res.body]).toEqual([200, { liked: false, likesCount: 0 }])
    }
  })

  it('succeeds for a paid episode that is not bought (there is nothing to remove)', async () => {
    const { comicId } = await episode({ price: 10 })

    expect((await reader(readerId).unlike(comicId)).body).toEqual({ liked: false, likesCount: 0 })
  })

  it('is refused for a guest (401) and a moderator (403)', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(readerId, episodeId)

    const guest = await as().unlike(comicId)
    const mod = await (await moderator()).unlike(comicId)

    expect([guest.status, mod.status]).toEqual([401, 403])
    expect((await likeRow(readerId, episodeId))?.liked).toBe(true)
  })

  it('works for the reader who liked an episode that was hidden since, and the like is gone', async () => {
    const { comicId, episodeId } = await episode()
    await reader(readerId).like(comicId)
    await hideEpisode(episodeId)

    const res = await reader(readerId).unlike(comicId)

    expect([res.status, res.body.liked]).toEqual([200, false])
    expect((await likeRow(readerId, episodeId))?.liked).toBe(false)
  })

  it('is a 404 for an episode that the reader cannot see and never had a row for, as for a missing one', async () => {
    const hidden = await episode({ isHidden: true })
    const draft = await episode({ status: 'draft' })
    const visible = await episode()

    for (const [comicId, number] of [
      [hidden.comicId, 1],
      [draft.comicId, 1],
      [visible.comicId, 2],
      [999_999, 1],
      ['abc', 1],
      [visible.comicId, 'abc'],
    ] as [number | string, number | string][]) {
      expect([comicId, number, (await reader(readerId).unlike(comicId, number)).status]).toEqual([comicId, number, 404])
    }
  })

  it('keeps one consistent row when liking and removing race', async () => {
    const { comicId, episodeId } = await episode()

    await Promise.all([
      ...Array.from({ length: 3 }, () => reader(readerId).like(comicId)),
      reader(readerId).unlike(comicId),
      reader(readerId).unlike(comicId),
    ])

    expect(await rowCount(episodeId)).toBeLessThanOrEqual(1)
    const liked = (await likeRow(readerId, episodeId))?.liked ?? false
    expect((await as().episodes(comicId)).body.items[0].likesCount).toBe(liked ? 1 : 0)
    expect((await reader(readerId).read(comicId)).body).toMatchObject({ liked, likesCount: liked ? 1 : 0 })
  })
})

describe('likes and purchases share one row without touching each other', () => {
  it('liking and un-liking leave the purchase as it was, and a purchase leaves the like', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })
    await fx.purchase(readerId, episodeId)
    const bought = await likeRow(readerId, episodeId)

    await reader(readerId).like(comicId)
    const liked = await likeRow(readerId, episodeId)
    await reader(readerId).unlike(comicId)
    const unliked = await likeRow(readerId, episodeId)
    await fx.purchase(readerId, episodeId)

    expect(bought).toMatchObject({ liked: false, pricePaid: 10 })
    expect(liked).toEqual({ ...bought, liked: true })
    expect(unliked).toEqual({ ...bought, liked: false })
    expect(await fx.accessOf(readerId, episodeId)).toMatchObject({ purchased: true, pricePaid: 10, liked: false })
  })

  it('a like alone is not a purchase: the episode is still locked and the row has no purchase', async () => {
    const { comicId, episodeId } = await episode()
    await reader(readerId).like(comicId)

    expect(await likeRow(readerId, episodeId)).toEqual({ liked: true, purchasedAt: null, pricePaid: null })
    expect(await fx.accessOf(readerId, episodeId)).toMatchObject({ purchased: false, liked: true })
  })

  describe('and the author deleting the episode', () => {
    const delApp = () => {
      const fakeApp = createTestApp(pool, { storage: createFakeStorage() }).app
      return auth(fakeApp, fx.bearer(ownerId))
    }

    it('deletes an episode that only has likes, as one with no history', async () => {
      const { comicId, episodeId } = await episode()
      await reader(readerId).like(comicId)

      const res = await delApp().delete(`/api/author/episodes/${episodeId}`)

      expect(res.body).toEqual({ result: 'deleted' })
      expect((await pool.query('SELECT 1 FROM episode WHERE id = $1', [episodeId])).rowCount).toBe(0)
    })

    it('still only hides an episode that was bought, likes or no likes', async () => {
      const { comicId, episodeId } = await episode({ price: 10 })
      await fx.purchase(readerId, episodeId)
      await reader(readerId).like(comicId)

      const res = await delApp().delete(`/api/author/episodes/${episodeId}`)

      expect(res.body).toEqual({ result: 'hidden' })
      expect(await fx.accessOf(readerId, episodeId)).toMatchObject({ purchased: true, liked: true })
    })
  })
})

describe('the episode list and the reader page', () => {
  it('give a guest the count and liked false', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(await fx.createUser(), episodeId)

    const list = await as().episodes(comicId)
    const page = await as().read(comicId)

    expect(list.body.items[0]).toMatchObject({ likesCount: 1, liked: false })
    expect(page.body).toMatchObject({ likesCount: 1, liked: false, likeAccess: 'open', locked: false })
  })

  it('give a reader the own like, and the same count in both places', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(await fx.createUser(), episodeId)

    const before = await reader(readerId).read(comicId)
    await reader(readerId).like(comicId)
    const list = await reader(readerId).episodes(comicId)
    const page = await reader(readerId).read(comicId)

    expect(before.body).toMatchObject({ likesCount: 1, liked: false, likeAccess: 'open' })
    expect(list.body.items[0]).toMatchObject({ likesCount: 2, liked: true })
    expect(page.body).toMatchObject({ likesCount: 2, liked: true, likeAccess: 'open' })
  })

  it('do not show one reader the like of another', async () => {
    const { comicId } = await episode()
    await reader(await fx.createUser()).like(comicId)

    const list = await reader(readerId).episodes(comicId)

    expect(list.body.items[0]).toMatchObject({ likesCount: 1, liked: false })
  })

  it('tell the author it is their own episode, and a moderator that it cannot be liked', async () => {
    const { comicId, episodeId } = await episode()
    await fx.like(readerId, episodeId)

    const author = await reader(ownerId).read(comicId)
    const mod = await (await moderator()).read(comicId)

    expect(author.body).toMatchObject({ liked: false, likeAccess: 'own_episode', likesCount: 1 })
    expect(mod.body).toMatchObject({ liked: false, likeAccess: 'unavailable', likesCount: 1 })
  })

  it('offer no like on a locked episode, but show its count', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })
    await fx.like(await fx.createUser(), episodeId)

    const guest = await as().read(comicId)
    const readerPage = await reader(readerId).read(comicId)

    expect(guest.body).toMatchObject({ locked: true, likeAccess: 'unavailable', likesCount: 1, liked: false })
    expect(readerPage.body).toMatchObject({ locked: true, likeAccess: 'unavailable', likesCount: 1 })
  })

  it('offer a like on a bought episode, also when it was hidden since', async () => {
    const { comicId, episodeId } = await episode({ price: 10 })
    await fx.purchase(readerId, episodeId)
    await hideEpisode(episodeId)

    const page = await reader(readerId).read(comicId)

    expect(page.body).toMatchObject({ locked: false, likeAccess: 'open' })
  })
})

describe('caching', () => {
  const PRIVATE = 'private, no-store'

  it('forbids storing every answer that holds the viewer’s own state', async () => {
    const { comicId } = await episode()
    const paid = await fx.createEpisode({ comicId, number: 2, price: 10 })
    await fx.purchase(await fx.createUser(), paid)
    const mod = await moderator()
    const answers = [
      await as().episodes(comicId),
      await reader(readerId).episodes(comicId),
      await as().read(comicId),
      await reader(readerId).read(comicId),
      await mod.read(comicId),
      await reader(readerId).like(comicId),
      await reader(readerId).like(comicId),
      await reader(readerId).like(comicId, 2),
      await reader(readerId).like(comicId, 99),
      await reader(readerId).like('abc'),
      await reader(ownerId).like(comicId),
      await as().like(comicId),
      await mod.like(comicId),
      await reader(readerId).unlike(comicId),
      await reader(readerId).unlike(comicId, 99),
      await as().unlike(comicId),
      await mod.unlike(comicId),
    ]

    expect(answers.map((res) => res.headers['cache-control'])).toEqual(Array(answers.length).fill(PRIVATE))
  })

  it('refuses a request beyond the limit with 429 and still stores nothing', async () => {
    const limited = createTestApp(pool, { rateLimits: { ...NO_RATE_LIMITS, write: { windowMs: 60_000, limit: 2 } } }).app
    const { comicId, episodeId } = await episode()
    const send = () => request(limited).put(`/api/comics/${comicId}/episodes/1/like`).set('Authorization', fx.bearer(readerId))

    const statuses = [(await send()).status, (await send()).status]
    const third = await send()

    expect(statuses).toEqual([200, 200])
    expect([third.status, third.body.error.code, third.headers['cache-control']]).toEqual([429, 'RATE_LIMITED', PRIVATE])
    expect(await rowCount(episodeId)).toBe(1)
  })
})
