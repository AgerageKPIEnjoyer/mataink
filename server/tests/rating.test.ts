// Rating a comic (ТЗ 4.1.5-07): PUT and DELETE /api/comics/:comicId/rating and what the comic page says about it.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { RATING_MESSAGES } from '@mataink/shared'
import { createFixtures, GENRE } from './fixtures.js'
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

const NO_BODY = Symbol('no body')

const as = (authorization?: string) => {
  const withAuth = (req: request.Test) => (authorization === undefined ? req : req.set('Authorization', authorization))
  return {
    rate: (comicId: number | string, body: unknown = { rating: 4 }) => {
      const put = withAuth(request(app).put(`/api/comics/${comicId}/rating`))
      return body === NO_BODY ? put : put.send(body as object)
    },
    clear: (comicId: number | string) => withAuth(request(app).delete(`/api/comics/${comicId}/rating`)),
    page: (comicId: number) => withAuth(request(app).get(`/api/comics/${comicId}`)),
    episodes: (comicId: number) => withAuth(request(app).get(`/api/comics/${comicId}/episodes`)),
    addToLibrary: (comicId: number) => withAuth(request(app).put(`/api/library/${comicId}`)),
    removeFromLibrary: (comicId: number) => withAuth(request(app).delete(`/api/library/${comicId}`)),
  }
}

const reader = (userId: number) => as(fx.bearer(userId))

const rowOf = async (userId: number, comicId: number) =>
  (
    await pool.query<{ inLibrary: boolean; addedAt: Date | null; rating: number | null }>(
      `SELECT in_library AS "inLibrary", added_at AS "addedAt", rating
         FROM reader_comic WHERE user_id = $1 AND comic_id = $2`,
      [userId, comicId],
    )
  ).rows[0]

const rowCount = async (comicId: number) =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM reader_comic WHERE comic_id = $1', [comicId])).rows[0]!
    .n

const hide = (comicId: number) => pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])

describe('setting a rating', () => {
  it('stores the rating and answers with the new numbers', async () => {
    const id = await comic()
    await fx.rate(await fx.createUser(), id, 5)

    const res = await reader(readerId).rate(id, { rating: 4 })

    expect([res.status, res.body]).toEqual([200, { myRating: 4, averageRating: 4.5, ratingsCount: 2 }])
    expect((await rowOf(readerId, id))?.rating).toBe(4)
  })

  it('changes it, and the same value again changes nothing', async () => {
    const id = await comic()

    await reader(readerId).rate(id, { rating: 2 })
    const changed = await reader(readerId).rate(id, { rating: 5 })
    const again = await reader(readerId).rate(id, { rating: 5 })

    expect(changed.body).toEqual({ myRating: 5, averageRating: 5, ratingsCount: 1 })
    expect(again.body).toEqual(changed.body)
    expect(await rowCount(id)).toBe(1)
  })

  it('lets an author rate the comic of somebody else', async () => {
    const id = await comic()
    const otherAuthor = await fx.createAuthor()

    const res = await reader(otherAuthor).rate(id, { rating: 3 })

    expect([res.status, res.body.myRating]).toEqual([200, 3])
  })

  it('is refused for a guest (401)', async () => {
    const id = await comic()

    const res = await as().rate(id)

    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHORIZED'])
    expect(await rowCount(id)).toBe(0)
  })

  it('is refused for a moderator (403), also when the comic does not exist', async () => {
    const id = await comic()
    const moderator = as(fx.bearer(await fx.moderatorId(), 'moderator'))

    const real = await moderator.rate(id)
    const missing = await moderator.rate(999_999)

    expect([real.status, real.body.error.code]).toEqual([403, 'FORBIDDEN'])
    expect(missing.status).toBe(403)
    expect(await rowCount(id)).toBe(0)
  })

  it('is refused for the author of the comic (403) and stores nothing', async () => {
    const id = await comic()

    const res = await reader(ownerId).rate(id)

    expect([res.status, res.body.error.code, res.body.error.message]).toEqual([
      403,
      'FORBIDDEN',
      RATING_MESSAGES.ownComic,
    ])
    expect(await rowCount(id)).toBe(0)
  })

  it('is a 404 for a draft, a hidden, a missing comic and a bad id, whoever asks', async () => {
    const draft = await comic({ status: 'draft' })
    const hidden = await comic({ isHidden: true })

    for (const id of [draft, hidden, 999_999, 'abc', '0', '-1', '1.5']) {
      const res = await reader(readerId).rate(id)
      expect([id, res.status, res.body.error.code]).toEqual([id, 404, 'NOT_FOUND'])
    }
    // The author's own draft or hidden comic is not visible either: not found, rather than forbidden.
    expect((await reader(ownerId).rate(draft)).status).toBe(404)
    expect((await reader(ownerId).rate(hidden)).status).toBe(404)
    expect(await rowCount(draft)).toBe(0)
    expect(await rowCount(hidden)).toBe(0)
  })

  it('leaves the old rating of a comic that was hidden since', async () => {
    const id = await comic()
    await reader(readerId).rate(id, { rating: 2 })
    await hide(id)

    const res = await reader(readerId).rate(id, { rating: 5 })

    expect(res.status).toBe(404)
    expect((await rowOf(readerId, id))?.rating).toBe(2)
  })

  it.each([
    ['zero', { rating: 0 }],
    ['six', { rating: 6 }],
    ['negative', { rating: -1 }],
    ['a fraction', { rating: 3.5 }],
    ['a string', { rating: '4' }],
    ['null', { rating: null }],
    ['an array', { rating: [4] }],
    ['a missing field', {}],
    ['another field', { stars: 4 }],
    ['an empty body', NO_BODY],
  ])('refuses %s with a 400 and stores nothing', async (_name, body) => {
    const id = await comic()

    const res = await reader(readerId).rate(id, body)

    expect([res.status, res.body.error.code, res.body.error.fields]).toEqual([
      400,
      'VALIDATION_ERROR',
      { rating: RATING_MESSAGES.invalid },
    ])
    expect(await rowCount(id)).toBe(0)
  })

  it('keeps one row when the same reader sends many requests at once', async () => {
    const id = await comic()

    const results = await Promise.all([1, 2, 3, 4, 5, 1, 2, 3, 4, 5].map((rating) => reader(readerId).rate(id, { rating })))

    expect(results.map((res) => res.status)).toEqual(Array(10).fill(200))
    expect(await rowCount(id)).toBe(1)
    expect((await rowOf(readerId, id))?.rating).toBeGreaterThanOrEqual(1)
  })

  it('keeps the numbers right when several readers rate at once', async () => {
    const id = await comic()
    const readers = await Promise.all([1, 2, 3, 4].map(() => fx.createUser()))

    await Promise.all(readers.map((userId, index) => reader(userId).rate(id, { rating: index + 2 })))

    expect((await reader(readerId).page(id)).body).toMatchObject({ averageRating: 3.5, ratingsCount: 4 })
  })
})

describe('removing a rating', () => {
  it('clears it and answers with the new numbers; the row stays', async () => {
    const id = await comic()
    await fx.rate(await fx.createUser(), id, 3)
    await reader(readerId).rate(id, { rating: 5 })

    const res = await reader(readerId).clear(id)

    expect([res.status, res.body]).toEqual([200, { myRating: null, averageRating: 3, ratingsCount: 1 }])
    expect(await rowOf(readerId, id)).toMatchObject({ rating: null })
  })

  it('succeeds again, and when there was nothing to remove on a visible comic', async () => {
    const id = await comic()
    await reader(readerId).rate(id)

    const first = await reader(readerId).clear(id)
    const second = await reader(readerId).clear(id)
    const never = await reader(await fx.createUser()).clear(id)

    for (const res of [first, second, never]) {
      expect([res.status, res.body.myRating]).toEqual([200, null])
    }
  })

  it('is refused for a guest (401) and a moderator (403)', async () => {
    const id = await comic()
    await reader(readerId).rate(id)

    const guest = await as().clear(id)
    const moderator = await as(fx.bearer(await fx.moderatorId(), 'moderator')).clear(id)

    expect([guest.status, moderator.status]).toEqual([401, 403])
    expect((await rowOf(readerId, id))?.rating).toBe(4)
  })

  it('succeeds on a hidden comic for a reader who rated it, and the rating is gone', async () => {
    const id = await comic()
    await reader(readerId).rate(id, { rating: 2 })
    await hide(id)

    const res = await reader(readerId).clear(id)

    expect([res.status, res.body.myRating]).toEqual([200, null])
    expect((await rowOf(readerId, id))?.rating).toBeNull()
  })

  it('is a 404 on a hidden or draft comic for a reader who has nothing to do with it, as for a missing comic', async () => {
    const hidden = await comic({ isHidden: true })
    const draft = await comic({ status: 'draft' })

    for (const id of [hidden, draft, 999_999, 'abc']) {
      expect([id, (await reader(readerId).clear(id)).status]).toEqual([id, 404])
    }
  })

  it('is a 200 no-op for the author of the comic', async () => {
    const id = await comic()

    const res = await reader(ownerId).clear(id)

    expect([res.status, res.body.myRating]).toEqual([200, null])
  })

  it('keeps one consistent row when setting and removing race', async () => {
    const id = await comic()

    await Promise.all([
      ...[1, 2, 3].map((rating) => reader(readerId).rate(id, { rating })),
      reader(readerId).clear(id),
      reader(readerId).clear(id),
    ])

    expect(await rowCount(id)).toBeLessThanOrEqual(1)
    const rating = (await rowOf(readerId, id))?.rating ?? null
    const average = (await reader(readerId).page(id)).body
    expect(average.ratingsCount).toBe(rating === null ? 0 : 1)
  })
})

describe('rating and the library share one row without touching each other', () => {
  it('rating a comic does not put it into the library', async () => {
    const id = await comic()

    await reader(readerId).rate(id, { rating: 4 })

    expect(await rowOf(readerId, id)).toEqual({ inLibrary: false, addedAt: null, rating: 4 })
  })

  it('setting, changing and removing a rating leave in_library and added_at as they were', async () => {
    const id = await comic()
    await reader(readerId).addToLibrary(id)
    const before = await rowOf(readerId, id)

    await reader(readerId).rate(id, { rating: 3 })
    const set = await rowOf(readerId, id)
    await reader(readerId).rate(id, { rating: 5 })
    const changed = await rowOf(readerId, id)
    await reader(readerId).clear(id)
    const cleared = await rowOf(readerId, id)

    expect(before).toMatchObject({ inLibrary: true, rating: null })
    expect(set).toEqual({ ...before, rating: 3 })
    expect(changed).toEqual({ ...before, rating: 5 })
    expect(cleared).toEqual({ ...before, rating: null })
  })

  it('clearing a rating of a comic that is not in the library keeps it out of the library', async () => {
    const id = await comic()
    await reader(readerId).rate(id, { rating: 4 })

    await reader(readerId).clear(id)

    expect(await rowOf(readerId, id)).toEqual({ inLibrary: false, addedAt: null, rating: null })
  })

  it('adding to the library, adding again and removing from it leave the rating as it was', async () => {
    const id = await comic()
    await reader(readerId).rate(id, { rating: 4 })

    await reader(readerId).addToLibrary(id)
    await reader(readerId).addToLibrary(id)
    const added = await rowOf(readerId, id)
    await reader(readerId).removeFromLibrary(id)
    const removed = await rowOf(readerId, id)

    expect(added).toMatchObject({ inLibrary: true, rating: 4 })
    expect(removed).toEqual({ inLibrary: false, addedAt: null, rating: 4 })
    expect((await reader(readerId).page(id)).body).toMatchObject({ myRating: 4, ratingsCount: 1 })
  })
})

describe('the comic page', () => {
  it('shows a guest the average, no own rating, and offers rating (the click leads to the login)', async () => {
    const id = await comic()
    await fx.rate(await fx.createUser(), id, 4)

    const res = await as().page(id)

    expect(res.body).toMatchObject({ averageRating: 4, ratingsCount: 1, myRating: null, ratingAccess: 'open' })
  })

  it('shows a reader their own rating, and none before they rate', async () => {
    const id = await comic()

    const before = await reader(readerId).page(id)
    await reader(readerId).rate(id, { rating: 2 })
    const after = await reader(readerId).page(id)

    expect(before.body).toMatchObject({ myRating: null, ratingAccess: 'open', averageRating: null, ratingsCount: 0 })
    expect(after.body).toMatchObject({ myRating: 2, ratingAccess: 'open', averageRating: 2, ratingsCount: 1 })
  })

  it('does not show one reader the rating of another', async () => {
    const id = await comic()
    await reader(await fx.createUser()).rate(id, { rating: 5 })

    expect((await reader(readerId).page(id)).body).toMatchObject({ myRating: null, ratingsCount: 1 })
  })

  it('tells the author it is their own comic, and a moderator that it cannot be rated', async () => {
    const id = await comic()
    await fx.rate(readerId, id, 3)

    const author = await reader(ownerId).page(id)
    const moderator = await as(fx.bearer(await fx.moderatorId(), 'moderator')).page(id)

    expect(author.body).toMatchObject({ myRating: null, ratingAccess: 'own_comic', averageRating: 3 })
    expect(moderator.body).toMatchObject({ myRating: null, ratingAccess: 'unavailable', averageRating: 3 })
  })

  it('does not offer rating on a hidden comic to a buyer, but keeps their rating and the average', async () => {
    const id = await comic()
    const episodeId = await fx.createEpisode({ comicId: id, number: 1, price: 10 })
    await reader(readerId).rate(id, { rating: 4 })
    await fx.purchase(readerId, episodeId)
    await hide(id)

    const res = await reader(readerId).page(id)

    expect(res.body).toMatchObject({ myRating: 4, ratingAccess: 'unavailable', averageRating: 4, ratingsCount: 1 })
  })

  it('gives the card, the catalog and the page the same average', async () => {
    const id = await comic()
    for (const rating of [5, 4, 4]) {
      await reader(await fx.createUser()).rate(id, { rating })
    }

    const page = await as().page(id)
    const catalog = await request(app).get('/api/comics')
    const card = (catalog.body.items as { id: number; averageRating: number | null }[]).find((item) => item.id === id)

    expect(page.body.averageRating).toBe(4.3)
    expect(card?.averageRating).toBe(4.3)
  })
})

describe('caching', () => {
  const PRIVATE = 'private, no-store'

  it('forbids storing every answer that holds the viewer’s own state', async () => {
    const id = await comic()
    await fx.createEpisode({ comicId: id, number: 1 })
    const moderator = as(fx.bearer(await fx.moderatorId(), 'moderator'))
    const answers = [
      await as().page(id),
      await reader(readerId).page(id),
      await moderator.page(id),
      await as().page(999_999),
      await as().episodes(id),
      await reader(readerId).episodes(id),
      await request(app).get(`/api/comics/${id}/episodes/1`),
      await reader(readerId).rate(id, { rating: 4 }),
      await reader(readerId).rate(id, { rating: 9 }),
      await reader(readerId).rate(999_999),
      await reader(ownerId).rate(id),
      await as().rate(id),
      await moderator.rate(id),
      await reader(readerId).clear(id),
      await as().clear(id),
    ]

    expect(answers.map((res) => res.headers['cache-control'])).toEqual(Array(answers.length).fill(PRIVATE))
  })

  it('refuses a request beyond the limit with 429 and still stores nothing', async () => {
    const limited = createTestApp(pool, { rateLimits: { ...NO_RATE_LIMITS, write: { windowMs: 60_000, limit: 2 } } }).app
    const id = await comic()
    const send = () =>
      request(limited).put(`/api/comics/${id}/rating`).set('Authorization', fx.bearer(readerId)).send({ rating: 4 })

    const statuses = [(await send()).status, (await send()).status]
    const third = await send()

    expect(statuses).toEqual([200, 200])
    expect([third.status, third.body.error.code, third.headers['cache-control']]).toEqual([429, 'RATE_LIMITED', PRIVATE])
  })
})
