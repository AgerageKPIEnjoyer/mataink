// GET /api/genres and GET /api/comics against the real test database.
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
  ownerId = await fx.createAuthor()
  app = createTestApp(pool).app
})

// Leave nothing behind for the other test files, which share this database.
afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const list = (query: Record<string, string | string[]> = {}) => request(app).get('/api/comics').query(query)
const titles = (res: { body: { items: { title: string }[] } }) => res.body.items.map((item) => item.title)

describe('GET /api/genres', () => {
  it('returns the 8 genres of the handbook', async () => {
    const res = await request(app).get('/api/genres')

    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(8)
    expect(res.body[0]).toEqual({ id: 1, name: 'Бойовик' })
    expect(res.body[7]).toEqual({ id: 8, name: 'Романтика' })
  })
})

describe('catalog', () => {
  it('lists only published comics that are not hidden', async () => {
    await fx.createComic({ ownerId, title: 'Visible' })
    await fx.createComic({ ownerId, title: 'Draft', status: 'draft' })
    await fx.createComic({ ownerId, title: 'Hidden', isHidden: true })

    const res = await list()

    expect(res.status).toBe(200)
    expect(titles(res)).toEqual(['Visible'])
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 1, totalPages: 1 })
  })

  it('returns the card data: cover link, genres, authors and rating', async () => {
    const id = await fx.createComic({
      ownerId,
      title: 'Card',
      genres: [GENRE.noir, GENRE.mystery],
      credits: [{ name: 'Jonathan Vance' }, { name: 'Elina Thorne' }],
    })
    await fx.rate(await fx.createUser(), id, 5)
    await fx.rate(await fx.createUser(), id, 4)
    await fx.createComic({ ownerId, title: 'Unrated' })

    const res = await list({ sort: 'newest' })
    const card = res.body.items.find((item: { id: number }) => item.id === id)

    expect(card).toEqual({
      id,
      title: 'Card',
      coverUrl: expect.stringContaining(`/covers/comic-`),
      genres: [
        { id: GENRE.noir, name: 'Нуар' },
        { id: GENRE.mystery, name: 'Містика' },
      ],
      authors: ['Jonathan Vance', 'Elina Thorne'],
      averageRating: 4.5,
    })
    expect(res.body.items.find((item: { title: string }) => item.title === 'Unrated').averageRating).toBeNull()
  })

  it('pages by 20 and reports the totals, also past the last page', async () => {
    for (let i = 1; i <= 45; i += 1) {
      await fx.createComic({ ownerId, title: `Comic ${String(i).padStart(2, '0')}` })
    }

    const first = await list({ page: '1' })
    const second = await list({ page: '2' })
    const third = await list({ page: '3' })
    const beyond = await list({ page: '4' })

    expect([first, second, third].map((res) => res.body.items.length)).toEqual([20, 20, 5])
    expect(first.body).toMatchObject({ page: 1, pageSize: 20, total: 45, totalPages: 3 })
    expect(beyond.body).toMatchObject({ items: [], page: 4, total: 45, totalPages: 3 })
    const all = [first, second, third].flatMap((res) => res.body.items.map((item: { id: number }) => item.id))
    expect(new Set(all).size).toBe(45)
  })

  it('sorts by newest first by default', async () => {
    await fx.createComic({ ownerId, title: 'Old', createdAt: '2025-01-01' })
    await fx.createComic({ ownerId, title: 'New', createdAt: '2026-01-01' })
    await fx.createComic({ ownerId, title: 'Middle', createdAt: '2025-06-01' })

    expect(titles(await list())).toEqual(['New', 'Middle', 'Old'])
    expect(titles(await list({ sort: 'newest' }))).toEqual(['New', 'Middle', 'Old'])
  })

  it('sorts by popularity: views of the public episodes only', async () => {
    const quiet = await fx.createComic({ ownerId, title: 'Quiet', createdAt: '2025-03-01' })
    const busy = await fx.createComic({ ownerId, title: 'Busy', createdAt: '2025-01-01' })
    const middle = await fx.createComic({ ownerId, title: 'Middle', createdAt: '2025-02-01' })
    const faked = await fx.createComic({ ownerId, title: 'Faked views', createdAt: '2025-04-01' })
    await fx.createEpisode({ comicId: quiet, number: 1, views: 10 })
    await fx.createEpisode({ comicId: busy, number: 1, views: 300 })
    await fx.createEpisode({ comicId: busy, number: 2, views: 200 })
    await fx.createEpisode({ comicId: middle, number: 1, views: 50 })
    // None of these counts: not approved, not yet released, hidden.
    await fx.createEpisode({ comicId: faked, number: 1, views: 9999, status: 'on_moderation' })
    await fx.createEpisode({ comicId: faked, number: 2, views: 9999, status: 'approved', publishAt: '2999-01-01' })
    await fx.createEpisode({ comicId: faked, number: 3, views: 9999, isHidden: true })

    expect(titles(await list({ sort: 'popular' }))).toEqual(['Busy', 'Middle', 'Quiet', 'Faked views'])
  })

  it('filters by one genre, which only has to be among the genres of the comic', async () => {
    await fx.createComic({ ownerId, title: 'Both', genres: [GENRE.fantasy, GENRE.adventure] })
    await fx.createComic({ ownerId, title: 'Fantasy only', genres: [GENRE.fantasy] })
    await fx.createComic({ ownerId, title: 'Noir', genres: [GENRE.noir] })

    expect((titles(await list({ genre: String(GENRE.fantasy) })) as string[]).sort()).toEqual(['Both', 'Fantasy only'])
    expect(titles(await list({ genre: String(GENRE.adventure) }))).toEqual(['Both'])
    expect((await list({ genre: String(GENRE.romance) })).body.total).toBe(0)
  })

  it('combines a genre with a text query', async () => {
    await fx.createComic({ ownerId, title: 'Dragon war', genres: [GENRE.fantasy] })
    await fx.createComic({ ownerId, title: 'Dragon noir', genres: [GENRE.noir] })

    expect(titles(await list({ q: 'dragon', genre: String(GENRE.noir) }))).toEqual(['Dragon noir'])
  })
})

describe('search', () => {
  it('finds a comic by title, by author name and by synopsis', async () => {
    await fx.createComic({ ownerId, title: 'Midnight Meridian', synopsis: 'A detective story.' })
    await fx.createComic({ ownerId, title: 'Other', credits: [{ name: 'Kaelen Cross' }] })
    await fx.createComic({ ownerId, title: 'Third', synopsis: 'A lighthouse keeper finds a map.' })

    expect(titles(await list({ q: 'meridian' }))).toEqual(['Midnight Meridian'])
    expect(titles(await list({ q: 'Kaelen' }))).toEqual(['Other'])
    expect(titles(await list({ q: 'lighthouse' }))).toEqual(['Third'])
  })

  it('finds English words by their stem', async () => {
    await fx.createComic({ ownerId, title: 'Heroes of the North' })

    expect(titles(await list({ q: 'hero' }))).toEqual(['Heroes of the North'])
  })

  it('finds a Ukrainian word by its base form (Hunspell dictionary)', async () => {
    await fx.createComic({
      ownerId,
      title: 'Ascend',
      synopsis: 'Історія про супергероїв, які рятують світ. Їх знає кожен.',
    })

    expect(titles(await list({ q: 'супергерой' }))).toEqual(['Ascend'])
    expect(titles(await list({ q: 'рятувати' }))).toEqual(['Ascend'])
    expect(titles(await list({ q: 'історія' }))).toEqual(['Ascend'])
  })

  it('matches whole words only, not parts of a word', async () => {
    await fx.createComic({ ownerId, title: 'Ascend of Titanblade', synopsis: 'The Titan Core wakes up.' })
    await fx.createComic({ ownerId, title: 'Titanborn' })

    expect(titles(await list({ q: 'titan' }))).toEqual(['Ascend of Titanblade'])
    expect((await list({ q: 'tita' })).body.total).toBe(0)
  })

  it('ranks a title hit above a synopsis hit', async () => {
    await fx.createComic({ ownerId, title: 'Quiet streets', synopsis: 'A dragon sleeps under the city.' })
    await fx.createComic({ ownerId, title: 'Dragon', synopsis: 'Nothing else.' })

    expect(titles(await list({ q: 'dragon' }))).toEqual(['Dragon', 'Quiet streets'])
    expect(titles(await list({ q: 'dragon', sort: 'relevance' }))).toEqual(['Dragon', 'Quiet streets'])
  })

  it('sorts search results by newest and popularity when asked', async () => {
    const older = await fx.createComic({ ownerId, title: 'Dragon old', createdAt: '2025-01-01' })
    await fx.createComic({ ownerId, title: 'Dragon new', createdAt: '2026-01-01' })
    await fx.createEpisode({ comicId: older, number: 1, views: 100 })

    expect(titles(await list({ q: 'dragon', sort: 'newest' }))).toEqual(['Dragon new', 'Dragon old'])
    expect(titles(await list({ q: 'dragon', sort: 'popular' }))).toEqual(['Dragon old', 'Dragon new'])
  })

  it('does not find drafts or hidden comics', async () => {
    await fx.createComic({ ownerId, title: 'Secret dragon', status: 'draft' })
    await fx.createComic({ ownerId, title: 'Hidden dragon', isHidden: true })

    expect((await list({ q: 'dragon' })).body.total).toBe(0)
  })

  it('finds a comic whose author was added later', async () => {
    const id = await fx.createComic({ ownerId, title: 'Plain' })
    await pool.query("INSERT INTO comic_credit (comic_id, person_name, credit_role) VALUES ($1, 'Marcus Cole', 'Сценарій')", [id])

    expect(titles(await list({ q: 'marcus' }))).toEqual(['Plain'])
  })

  it('answers an empty result without errors', async () => {
    await fx.createComic({ ownerId, title: 'Something' })

    const res = await list({ q: 'nothingmatchesthis' })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ items: [], total: 0, totalPages: 0 })
  })

  it('treats a query of only stop words or punctuation as no match', async () => {
    await fx.createComic({ ownerId, title: 'Something' })

    for (const q of ['the', '"', '& | !', '((']) {
      const res = await list({ q })
      expect(res.status).toBe(200)
      expect(res.body.total).toBe(0)
    }
  })

  it('treats a blank query as no query', async () => {
    await fx.createComic({ ownerId, title: 'Something' })

    expect((await list({ q: '   ' })).body.total).toBe(1)
  })

  it('is not affected by input that looks like SQL', async () => {
    await fx.createComic({ ownerId, title: 'Something' })

    for (const q of ["'; DROP TABLE comic; --", "' OR '1'='1", '1; SELECT pg_sleep(5)', '\\', '%', 'a:*']) {
      const res = await list({ q })
      expect(res.status).toBe(200)
    }
    expect((await list()).body.total).toBe(1)
  })
})

describe('query validation', () => {
  it('requires a query for relevance sorting', async () => {
    const res = await list({ sort: 'relevance' })

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(res.body.error.fields.sort).toBe('Сортування за релевантністю доступне лише разом із пошуковим запитом')
    expect((await list({ sort: 'relevance', q: '  ' })).status).toBe(400)
  })

  it.each([
    ['too long query', { q: 'a'.repeat(101) }, 'q'],
    ['repeated query', { q: ['a', 'b'] }, 'q'],
    ['unknown sort', { sort: 'random' }, 'sort'],
    ['genre not a number', { genre: 'abc' }, 'genre'],
    ['genre zero', { genre: '0' }, 'genre'],
    ['genre out of range', { genre: '99999999999' }, 'genre'],
    ['page zero', { page: '0' }, 'page'],
    ['page negative', { page: '-1' }, 'page'],
    ['page fraction', { page: '1.5' }, 'page'],
    ['page not a number', { page: 'abc' }, 'page'],
    ['page too large', { page: '10001' }, 'page'],
  ])('rejects %s with a message for the field', async (_case, query, field) => {
    const res = await list(query)

    expect(res.status).toBe(400)
    expect(res.body.error.fields[field]).toEqual(expect.any(String))
  })

  it('accepts a query of exactly 100 characters', async () => {
    expect((await list({ q: 'a'.repeat(100) })).status).toBe(200)
  })

  it('works without a token', async () => {
    expect((await list()).status).toBe(200)
  })
})
