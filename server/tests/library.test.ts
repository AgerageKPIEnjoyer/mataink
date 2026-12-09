// The reader's library: /api/library and the library state of the comic page.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { LIBRARY_PAGE_SIZE } from '@mataink/shared'
import { createFixtures, GENRE } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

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

const comic = (title: string, extra: { status?: 'draft' | 'published'; isHidden?: boolean } = {}) =>
  fx.createComic({ ownerId, title, genres: [GENRE.noir], ...extra })

const as = (userId: number) => {
  const authorization = fx.bearer(userId)
  return {
    add: (comicId: number | string) => request(app).put(`/api/library/${comicId}`).set('Authorization', authorization),
    remove: (comicId: number | string) =>
      request(app).delete(`/api/library/${comicId}`).set('Authorization', authorization),
    list: (query: Record<string, string> = {}) =>
      request(app).get('/api/library').query(query).set('Authorization', authorization),
    page: (comicId: number) => request(app).get(`/api/comics/${comicId}`).set('Authorization', authorization),
  }
}

const titles = async (userId: number, query: Record<string, string> = {}) =>
  ((await as(userId).list(query)).body.items as { title: string }[]).map((item) => item.title)

const rowOf = async (userId: number, comicId: number) =>
  (
    await pool.query<{ inLibrary: boolean; addedAt: Date | null; rating: number | null }>(
      `SELECT in_library AS "inLibrary", added_at AS "addedAt", rating
         FROM reader_comic WHERE user_id = $1 AND comic_id = $2`,
      [userId, comicId],
    )
  ).rows[0]

const hide = (comicId: number) => pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])

describe('adding and removing', () => {
  it('adds a published comic once, however often it is asked, and keeps the first time', async () => {
    const id = await comic('Nocturne')

    const first = await as(readerId).add(id)
    const added = (await rowOf(readerId, id))!.addedAt
    const second = await as(readerId).add(id)

    expect([first.status, first.body]).toEqual([200, { inLibrary: true }])
    expect([second.status, second.body]).toEqual([200, { inLibrary: true }])
    expect(await rowOf(readerId, id)).toEqual({ inLibrary: true, addedAt: added, rating: null })
    expect((await as(readerId).list()).body.total).toBe(1)
  })

  it('removes it, also when asked twice or when it was never there', async () => {
    const id = await comic('Nocturne')
    const never = await comic('Never added')
    await as(readerId).add(id)

    for (const response of [await as(readerId).remove(id), await as(readerId).remove(id), await as(readerId).remove(never)]) {
      expect([response.status, response.body]).toEqual([200, { inLibrary: false }])
    }

    expect(await titles(readerId)).toEqual([])
    expect(await rowOf(readerId, id)).toMatchObject({ inLibrary: false, addedAt: null })
  })

  it('keeps the rating of a comic that leaves the library', async () => {
    const id = await comic('Rated')
    await fx.rate(readerId, id, 4)

    await as(readerId).add(id)
    await as(readerId).remove(id)

    expect(await rowOf(readerId, id)).toEqual({ inLibrary: false, addedAt: null, rating: 4 })
    expect((await request(app).get(`/api/comics/${id}`)).body.averageRating).toBe(4)
  })

  it.each(['add', 'remove'] as const)('answers 404 to %s of a draft, a missing comic or a bad id', async (action) => {
    const draft = await comic('Draft', { status: 'draft' })

    for (const id of [draft, 999_999, 'abc', 0]) {
      expect((await as(readerId)[action](id)).status).toBe(404)
    }
    expect(await rowOf(readerId, draft)).toBeUndefined()
  })

  it('is for readers: a guest gets 401, a moderator 403', async () => {
    const id = await comic('Nocturne')
    const moderator = fx.bearer(await fx.moderatorId(), 'moderator')
    const calls = [
      () => request(app).get('/api/library'),
      () => request(app).put(`/api/library/${id}`),
      () => request(app).delete(`/api/library/${id}`),
    ]

    for (const call of calls) {
      expect((await call()).status).toBe(401)
      expect((await call().set('Authorization', moderator)).status).toBe(403)
    }
    expect((await pool.query('SELECT 1 FROM reader_comic')).rowCount).toBe(0)
  })

  it('lets an author save their own comic, and counts in the statistics', async () => {
    const id = await comic('Own work')

    expect((await as(ownerId).add(id)).status).toBe(200)
    await as(readerId).add(id)

    const stats = await request(app).get('/api/author/stats').set('Authorization', fx.bearer(ownerId))
    expect(stats.body.libraryUsers).toBe(2)
  })
})

describe('GET /api/library', () => {
  it('shows cards, the latest addition first, and is not cached', async () => {
    const [first, second, third] = [await comic('First'), await comic('Second'), await comic('Third')]
    // Not the order of the ids, so that it cannot come out right by accident.
    for (const id of [second, third, first]) await as(readerId).add(id)

    const res = await as(readerId).list()

    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toMatchObject({ page: 1, pageSize: LIBRARY_PAGE_SIZE, total: 3, totalPages: 1 })
    expect(res.body.items[0]).toEqual({
      id: first,
      title: 'First',
      coverUrl: expect.stringContaining('X-Amz-Signature='),
      genres: [{ id: GENRE.noir, name: 'Нуар' }],
      authors: [],
      averageRating: null,
    })
    expect(await titles(readerId)).toEqual(['First', 'Third', 'Second'])

    // Added again after a removal, it is the latest one.
    await as(readerId).remove(second)
    await as(readerId).add(second)
    expect(await titles(readerId)).toEqual(['Second', 'First', 'Third'])
  })

  it('leaves out a comic that was hidden, from the items and the total; it can still be removed, not added', async () => {
    const kept = await comic('Kept')
    const gone = await comic('Gone')
    await as(readerId).add(kept)
    await as(readerId).add(gone)

    await hide(gone)

    expect((await as(readerId).list()).body).toMatchObject({ total: 1, totalPages: 1 })
    expect(await titles(readerId)).toEqual(['Kept'])
    expect((await rowOf(readerId, gone))!.inLibrary).toBe(true)
    expect((await as(await fx.createUser()).add(gone)).status).toBe(404)
    expect((await as(readerId).add(gone)).status).toBe(404)
    expect((await as(readerId).remove(gone)).status).toBe(200)
    expect((await rowOf(readerId, gone))!.inLibrary).toBe(false)
    // Someone who never had it learns nothing about it.
    expect((await as(await fx.createUser()).remove(gone)).status).toBe(404)
  })

  it('loses the entry of a comic that is deleted', async () => {
    const id = await comic('Short lived')
    await as(readerId).add(id)

    await pool.query('DELETE FROM comic WHERE id = $1', [id])

    expect((await as(readerId).list()).body.total).toBe(0)
  })

  it('shows each reader their own list only', async () => {
    const other = await fx.createUser()
    await as(readerId).add(await comic('Mine'))
    await as(other).add(await comic('Theirs'))

    expect(await titles(readerId)).toEqual(['Mine'])
    expect(await titles(other)).toEqual(['Theirs'])
  })

  it(`is paged by ${LIBRARY_PAGE_SIZE}, and keeps the total past the end`, async () => {
    for (let n = 1; n <= LIBRARY_PAGE_SIZE + 2; n += 1) await as(readerId).add(await comic(`Comic ${n}`))

    const second = (await as(readerId).list({ page: '2' })).body
    const past = (await as(readerId).list({ page: '9' })).body

    expect(second.items.map((item: { title: string }) => item.title)).toEqual(['Comic 2', 'Comic 1'])
    expect(second).toMatchObject({ total: LIBRARY_PAGE_SIZE + 2, totalPages: 2 })
    expect(past).toMatchObject({ items: [], total: LIBRARY_PAGE_SIZE + 2, totalPages: 2 })
    expect((await as(readerId).list({ page: '0' })).status).toBe(400)
  })
})

describe('GET /api/library/purchases', () => {
  const purchases = (userId: number, query: Record<string, string> = {}) =>
    request(app).get('/api/library/purchases').query(query).set('Authorization', fx.bearer(userId))

  const boughtAt = (userId: number, episodeId: number, at: string) =>
    pool.query(
      'INSERT INTO reader_episode (user_id, episode_id, purchased_at, price_paid) VALUES ($1, $2, $3, 10)',
      [userId, episodeId, at],
    )

  const names = (body: { items: { comicTitle: string; number: number }[] }) =>
    body.items.map((item) => `${item.comicTitle} ${item.number}`)

  it('lists what the reader bought, the latest purchase first, and is not cached', async () => {
    const id = await comic('Bought')
    const first = await fx.createEpisode({ comicId: id, number: 1, title: 'Prologue', price: 10 })
    const second = await fx.createEpisode({ comicId: id, number: 2, price: 10 })
    await boughtAt(readerId, second, '2026-03-01T10:00:00Z')
    await boughtAt(readerId, first, '2026-03-02T10:00:00Z')

    const res = await purchases(readerId)

    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toMatchObject({ page: 1, pageSize: LIBRARY_PAGE_SIZE, total: 2, totalPages: 1 })
    expect(res.body.items[0]).toEqual({
      comicId: id,
      comicTitle: 'Bought',
      number: 1,
      title: 'Prologue',
      previewUrl: expect.stringContaining('X-Amz-Signature='),
      purchasedAt: '2026-03-02T10:00:00.000Z',
    })
    expect(names(res.body)).toEqual(['Bought 1', 'Bought 2'])
  })

  it('keeps hidden episodes and hidden comics, which buyers may still read', async () => {
    const shown = await comic('Shown')
    const gone = await comic('Gone')
    const hiddenEpisode = await fx.createEpisode({ comicId: shown, number: 1, price: 10, isHidden: true })
    const inHiddenComic = await fx.createEpisode({ comicId: gone, number: 1, price: 10 })
    await boughtAt(readerId, hiddenEpisode, '2026-03-01T10:00:00Z')
    await boughtAt(readerId, inHiddenComic, '2026-03-02T10:00:00Z')
    await hide(gone)

    expect(names((await purchases(readerId)).body)).toEqual(['Gone 1', 'Shown 1'])
    const reading = await request(app).get(`/api/comics/${gone}/episodes/1`).set('Authorization', fx.bearer(readerId))
    expect(reading.body.locked).toBe(false)
  })

  it('has no episode that was only opened or liked, and nothing of other readers', async () => {
    const id = await comic('Free')
    const free = await fx.createEpisode({ comicId: id, number: 1 })
    const paid = await fx.createEpisode({ comicId: id, number: 2, price: 10 })
    await fx.like(readerId, free)
    await fx.purchase(await fx.createUser(), paid)

    expect((await purchases(readerId)).body).toMatchObject({ items: [], total: 0, totalPages: 0 })
  })

  it('is paged, keeps the total past the end and refuses a bad page', async () => {
    const id = await comic('Long')
    for (let number = 1; number <= LIBRARY_PAGE_SIZE + 1; number += 1) {
      const episode = await fx.createEpisode({ comicId: id, number, price: 10, pages: 1 })
      await boughtAt(readerId, episode, `2026-03-01T10:${String(number).padStart(2, '0')}:00Z`)
    }

    expect(names((await purchases(readerId, { page: '2' })).body)).toEqual(['Long 1'])
    expect((await purchases(readerId, { page: '5' })).body).toMatchObject({
      items: [],
      total: LIBRARY_PAGE_SIZE + 1,
      totalPages: 2,
    })
    expect((await purchases(readerId, { page: 'x' })).status).toBe(400)
  })

  it('is for readers: a guest gets 401, a moderator 403', async () => {
    const moderator = fx.bearer(await fx.moderatorId(), 'moderator')

    expect((await request(app).get('/api/library/purchases')).status).toBe(401)
    expect((await request(app).get('/api/library/purchases').set('Authorization', moderator)).status).toBe(403)
  })
})

describe('libraryState of the comic page', () => {
  const stateFor = async (userId: number, comicId: number) => (await as(userId).page(comicId)).body.libraryState

  it('is "not_added" for a guest and for a moderator', async () => {
    const id = await comic('Nocturne')
    await as(readerId).add(id)

    const guest = await request(app).get(`/api/comics/${id}`)
    const moderator = await request(app)
      .get(`/api/comics/${id}`)
      .set('Authorization', fx.bearer(await fx.moderatorId(), 'moderator'))

    expect(guest.body.libraryState).toBe('not_added')
    expect(guest.headers['cache-control']).toBe('private, no-store')
    expect(moderator.body.libraryState).toBe('not_added')
  })

  it('follows the reader’s own library', async () => {
    const id = await comic('Nocturne')
    await as(await fx.createUser()).add(id)

    expect(await stateFor(readerId, id)).toBe('not_added')
    await as(readerId).add(id)
    expect(await stateFor(readerId, id)).toBe('added')
    await as(readerId).remove(id)
    expect(await stateFor(readerId, id)).toBe('not_added')
  })

  it('is "unavailable" only for a hidden comic that is not in the reader’s library', async () => {
    const id = await comic('Withdrawn')
    const episodeId = await fx.createEpisode({ comicId: id, number: 1, price: 10 })
    // Buyers still see the page of a hidden comic.
    const saved = await fx.createUser()
    const notSaved = await fx.createUser()
    await fx.purchase(saved, episodeId)
    await fx.purchase(notSaved, episodeId)
    await as(saved).add(id)

    await hide(id)

    expect(await stateFor(notSaved, id)).toBe('unavailable')
    expect(await stateFor(saved, id)).toBe('added')
    await as(saved).remove(id)
    expect(await stateFor(saved, id)).toBe('unavailable')
  })
})
