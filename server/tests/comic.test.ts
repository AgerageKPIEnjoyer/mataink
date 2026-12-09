// GET /api/comics/:id and GET /api/comics/:id/episodes.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures, GENRE } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let ownerId: number

beforeEach(async () => {
  await fx.reset()
  ownerId = await fx.createAuthor({
    bio: 'Rebecca Wilson & Tim Hook — Eisner nominees.',
    socialLinks: 'https://example.com/rw, javascript:alert(1) not-a-link\nhttp://example.org/tim  https://example.com/rw',
  })
  app = createTestApp(pool).app
})

// Leave nothing behind for the other test files, which share this database.
afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const comicPage = (id: number | string, authorization?: string) => {
  const req = request(app).get(`/api/comics/${id}`)
  return authorization ? req.set('Authorization', authorization) : req
}

const episodeList = (id: number | string, query: Record<string, string> = {}, authorization?: string) => {
  const req = request(app).get(`/api/comics/${id}/episodes`).query(query)
  return authorization ? req.set('Authorization', authorization) : req
}

const numbers = (res: { body: { items: { number: number }[] } }) => res.body.items.map((item) => item.number)

describe('GET /api/comics/:id', () => {
  it('returns the comic with genres, credits, rating, views and the author block', async () => {
    const id = await fx.createComic({
      ownerId,
      title: 'Ascend of Titanblade',
      synopsis: 'A story about superheroes.',
      genres: [GENRE.action, GENRE.superheroes],
      credits: [
        { name: 'Rebecca Wilson', role: 'Сценарій' },
        { name: 'Tim Hook', role: 'Художник' },
      ],
    })
    await fx.createEpisode({ comicId: id, number: 1, views: 100 })
    await fx.createEpisode({ comicId: id, number: 2, views: 40, price: 10 })
    // Views of episodes that are not public do not count.
    await fx.createEpisode({ comicId: id, number: 3, views: 5000, status: 'on_moderation' })
    await fx.createEpisode({ comicId: id, number: 4, views: 5000, isHidden: true })
    await fx.rate(await fx.createUser(), id, 5)
    await fx.rate(await fx.createUser(), id, 4)

    const res = await comicPage(id)

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      id,
      title: 'Ascend of Titanblade',
      synopsis: 'A story about superheroes.',
      coverUrl: expect.stringContaining('X-Amz-Signature='),
      genres: [
        { id: GENRE.action, name: 'Бойовик' },
        { id: GENRE.superheroes, name: 'Супергерої' },
      ],
      credits: [
        { name: 'Rebecca Wilson', role: 'Сценарій' },
        { name: 'Tim Hook', role: 'Художник' },
      ],
      averageRating: 4.5,
      ratingsCount: 2,
      viewsCount: 140,
      episodesCount: 2,
      author: {
        nickname: expect.stringMatching(/^fixture\d+$/),
        avatarUrl: null,
        bio: 'Rebecca Wilson & Tim Hook — Eisner nominees.',
        socialLinks: ['https://example.com/rw', 'http://example.org/tim'],
      },
      libraryState: 'not_added',
      myRating: null,
      ratingAccess: 'open',
    })
  })

  it('has no rating before anybody rates', async () => {
    const id = await fx.createComic({ ownerId })

    expect(await comicPage(id).then((res) => res.body)).toMatchObject({ averageRating: null, ratingsCount: 0, viewsCount: 0 })
  })

  it('answers 404 for unknown, draft and hidden comics, and for ids that cannot exist', async () => {
    const draft = await fx.createComic({ ownerId, status: 'draft' })
    const hidden = await fx.createComic({ ownerId, isHidden: true })

    for (const id of [draft, hidden, 999_999, 'abc', '0', '-1', '1.5', '99999999999', '1e3']) {
      const res = await comicPage(id)
      expect(res.status, String(id)).toBe(404)
      expect(res.body.error.code).toBe('NOT_FOUND')
    }
  })

  it('shows a hidden comic to a user who bought one of its episodes', async () => {
    const id = await fx.createComic({ ownerId, isHidden: true })
    const bought = await fx.createEpisode({ comicId: id, number: 1, price: 10 })
    await fx.createEpisode({ comicId: id, number: 2 })
    const buyer = await fx.createUser()
    const stranger = await fx.createUser()
    await fx.purchase(buyer, bought)

    expect((await comicPage(id, fx.bearer(buyer))).status).toBe(200)
    expect((await comicPage(id, fx.bearer(buyer))).body.episodesCount).toBe(1)
    expect((await comicPage(id, fx.bearer(stranger))).status).toBe(404)
    expect((await comicPage(id)).status).toBe(404)
  })

  it('never shows a draft comic, even to someone with a purchase', async () => {
    const id = await fx.createComic({ ownerId, status: 'draft' })
    const episode = await fx.createEpisode({ comicId: id, number: 1, price: 10 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, episode)

    expect((await comicPage(id, fx.bearer(buyer))).status).toBe(404)
  })

  it('answers 401 to an invalid token, so that the client can refresh', async () => {
    const id = await fx.createComic({ ownerId })

    for (const header of ['Bearer garbage', 'Basic abc', 'Bearer']) {
      const res = await comicPage(id, header)
      expect(res.status, header).toBe(401)
      expect(res.body.error.code).toBe('UNAUTHORIZED')
    }
  })

  it('works for a valid token of a moderator', async () => {
    const id = await fx.createComic({ ownerId })

    expect((await comicPage(id, fx.bearer(await fx.moderatorId(), 'moderator'))).status).toBe(200)
  })
})

describe('GET /api/comics/:id/episodes', () => {
  it('lists 10 episodes per page in order of their number', async () => {
    const id = await fx.createComic({ ownerId })
    for (let number = 25; number >= 1; number -= 1) {
      await fx.createEpisode({ comicId: id, number })
    }

    const first = await episodeList(id, { page: '1' })
    const second = await episodeList(id, { page: '2' })
    const third = await episodeList(id, { page: '3' })
    const beyond = await episodeList(id, { page: '4' })

    expect(numbers(first)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(numbers(second)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(numbers(third)).toEqual([21, 22, 23, 24, 25])
    expect(first.body).toMatchObject({ page: 1, pageSize: 10, total: 25, totalPages: 3 })
    expect(beyond.body).toMatchObject({ items: [], total: 25, totalPages: 3 })
  })

  it('returns what the list needs: access, price, date, likes, preview and purchase flag', async () => {
    const id = await fx.createComic({ ownerId })
    const free = await fx.createEpisode({ comicId: id, number: 1, createdAt: '2025-11-17T10:00:00Z' })
    const paid = await fx.createEpisode({ comicId: id, number: 2, price: 10, createdAt: '2025-11-24T10:00:00Z' })
    await fx.createEpisode({
      comicId: id,
      number: 3,
      status: 'approved',
      publishAt: '2025-12-01T08:00:00Z',
      createdAt: '2025-11-01T00:00:00Z',
    })
    await fx.like(await fx.createUser(), free)
    await fx.like(await fx.createUser(), free)
    await fx.like(await fx.createUser(), paid)
    const buyer = await fx.createUser()
    await fx.purchase(buyer, paid)

    const asGuest = await episodeList(id)
    const asBuyer = await episodeList(id, {}, fx.bearer(buyer))

    expect(asGuest.body.items).toEqual([
      {
        number: 1,
        title: 'Episode 1',
        previewUrl: expect.stringContaining('X-Amz-Signature='),
        publishedAt: '2025-11-17T10:00:00.000Z',
        likesCount: 2,
        liked: false,
        access: 'free',
        price: null,
        purchased: false,
      },
      expect.objectContaining({ number: 2, access: 'paid', price: 10, likesCount: 1, purchased: false }),
      // The planned publication time is the date shown.
      expect.objectContaining({ number: 3, publishedAt: '2025-12-01T08:00:00.000Z' }),
    ])
    expect(asBuyer.body.items.map((item: { purchased: boolean }) => item.purchased)).toEqual([false, true, false])
  })

  it('does not list episodes that are not released', async () => {
    const id = await fx.createComic({ ownerId })
    await fx.createEpisode({ comicId: id, number: 1 })
    await fx.createEpisode({ comicId: id, number: 2, status: 'draft' })
    await fx.createEpisode({ comicId: id, number: 3, status: 'on_moderation' })
    await fx.createEpisode({ comicId: id, number: 4, status: 'returned' })
    await fx.createEpisode({ comicId: id, number: 5, status: 'rejected' })
    await fx.createEpisode({ comicId: id, number: 6, status: 'approved', publishAt: '2999-01-01T00:00:00Z' })
    await fx.createEpisode({ comicId: id, number: 7, status: 'published', publishAt: '2999-01-01T00:00:00Z' })
    await fx.createEpisode({ comicId: id, number: 8, status: 'approved', publishAt: '2000-01-01T00:00:00Z' })
    await fx.createEpisode({ comicId: id, number: 9, status: 'approved' })
    await fx.createEpisode({ comicId: id, number: 10, isHidden: true })

    const res = await episodeList(id)

    expect(numbers(res)).toEqual([1, 8, 9])
    expect(res.body.total).toBe(3)
    expect((await comicPage(id)).body.episodesCount).toBe(3)
  })

  it('lists a hidden episode for its buyer only', async () => {
    const id = await fx.createComic({ ownerId })
    await fx.createEpisode({ comicId: id, number: 1 })
    const hidden = await fx.createEpisode({ comicId: id, number: 2, price: 10, isHidden: true })
    await fx.createEpisode({ comicId: id, number: 3 })
    const buyer = await fx.createUser()
    const other = await fx.createUser()
    await fx.purchase(buyer, hidden)

    expect(numbers(await episodeList(id, {}, fx.bearer(buyer)))).toEqual([1, 2, 3])
    expect(numbers(await episodeList(id, {}, fx.bearer(other)))).toEqual([1, 3])
    expect(numbers(await episodeList(id))).toEqual([1, 3])
  })

  it('does not let a purchase override the status or the publication time', async () => {
    const id = await fx.createComic({ ownerId })
    const draft = await fx.createEpisode({ comicId: id, number: 1, price: 10, status: 'draft' })
    const future = await fx.createEpisode({ comicId: id, number: 2, price: 10, status: 'approved', publishAt: '2999-01-01' })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, draft)
    await fx.purchase(buyer, future)

    expect((await episodeList(id, {}, fx.bearer(buyer))).body.total).toBe(0)
  })

  it('lists only the purchased episodes of a hidden comic', async () => {
    const id = await fx.createComic({ ownerId, isHidden: true })
    await fx.createEpisode({ comicId: id, number: 1 })
    const bought = await fx.createEpisode({ comicId: id, number: 2, price: 10 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, bought)

    const res = await episodeList(id, {}, fx.bearer(buyer))

    expect(numbers(res)).toEqual([2])
    expect((await episodeList(id)).status).toBe(404)
  })

  it('answers 404 for unknown, draft and hidden comics', async () => {
    const draft = await fx.createComic({ ownerId, status: 'draft' })
    const hidden = await fx.createComic({ ownerId, isHidden: true })

    for (const id of [draft, hidden, 999_999, 'abc']) {
      expect((await episodeList(id)).status, String(id)).toBe(404)
    }
  })

  it.each([{ page: '0' }, { page: 'abc' }, { page: '1.5' }])('rejects %o', async (query) => {
    const id = await fx.createComic({ ownerId })

    const res = await episodeList(id, query)

    expect(res.status).toBe(400)
    expect(res.body.error.fields.page).toEqual(expect.any(String))
  })

  it('answers 401 to an invalid token', async () => {
    const id = await fx.createComic({ ownerId })

    expect((await episodeList(id, {}, 'Bearer garbage')).status).toBe(401)
  })
})
