// Statistics, the sales report and the public profile of an author (ТЗ 4.1.2-12, 4.1.2-13, 4.1.4-09, 4.1.4-10).
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Express } from 'express'
import { reportPeriod } from '../src/services/transactionService.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express

beforeAll(() => {
  app = createTestApp(pool, { storage: createFakeStorage() }).app
})
beforeEach(async () => {
  await fx.reset()
})
afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const get = (path: string, userId?: number, role: 'reader' | 'moderator' = 'reader') => {
  const call = request(app).get(path)
  return userId === undefined ? call : call.set('Authorization', fx.bearer(userId, role))
}
const patchProfile = (userId: number, body: object) =>
  request(app).patch('/api/author/profile').set('Authorization', fx.bearer(userId)).send(body)

async function work(ownerId: number, title: string, episodes = 1) {
  const comicId = await fx.createComic({ ownerId, title })
  const episodeIds: number[] = []
  for (let number = 1; number <= episodes; number += 1) {
    episodeIds.push(await fx.createEpisode({ comicId, number, title: `Частина ${number}`, price: 10 }))
  }
  return { comicId, episodeIds }
}

/** A purchase that happened at the given moment. */
async function sale(episodeId: number, price: number, at: string, status = 'completed') {
  const buyerId = await fx.createUser()
  await pool.query(
    `INSERT INTO fin_transaction (user_id, type, coins, episode_id, status, created_at)
     VALUES ($1, 'purchase', $2, $3, $4, $5)`,
    [buyerId, -price, episodeId, status, at],
  )
}

describe('who may see the cabinet extras', () => {
  const paths = ['/api/author/stats', '/api/author/finance', '/api/author/profile']

  it.each(paths)('only an author: %s', async (path) => {
    const readerId = await fx.createUser()
    const moderatorId = await fx.moderatorId()

    expect((await get(path)).status).toBe(401)
    expect((await get(path, readerId)).status).toBe(403)
    expect((await get(path, moderatorId, 'moderator')).status).toBe(403)
    expect((await get(path, await fx.createAuthor())).status).toBe(200)
  })

  it('and only an author changes a profile', async () => {
    const readerId = await fx.createUser()
    expect((await patchProfile(readerId, { bio: 'x' })).status).toBe(403)
    expect((await request(app).patch('/api/author/profile').send({ bio: 'x' })).status).toBe(401)
  })
})

describe('GET /api/author/stats', () => {
  it('is zero for an author without works', async () => {
    const response = await get('/api/author/stats', await fx.createAuthor())

    expect(response.body).toEqual({ libraryUsers: 0, totalViews: 0 })
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('counts each user once and every view, over all own works, hidden ones too', async () => {
    const authorId = await fx.createAuthor()
    const first = await work(authorId, 'Перший', 2)
    const second = await work(authorId, 'Другий')
    const other = await work(await fx.createAuthor(), 'Чужий')
    const [both, one, removed] = [await fx.createUser(), await fx.createUser(), await fx.createUser()]
    const library = (userId: number, comicId: number, inLibrary = true) =>
      pool.query('INSERT INTO reader_comic (user_id, comic_id, in_library) VALUES ($1, $2, $3)', [
        userId,
        comicId,
        inLibrary,
      ])
    await library(both, first.comicId)
    await library(both, second.comicId)
    await library(one, second.comicId)
    await library(removed, first.comicId, false)
    await library(await fx.createUser(), other.comicId)
    const views = (episodeId: number, count: number) =>
      pool.query('UPDATE episode SET views_count = $2 WHERE id = $1', [episodeId, count])
    await views(first.episodeIds[0]!, 5)
    await views(first.episodeIds[1]!, 7)
    await views(second.episodeIds[0]!, 100)
    await views(other.episodeIds[0]!, 1000)
    await pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [second.comicId])

    const response = await get('/api/author/stats', authorId)

    expect(response.body).toEqual({ libraryUsers: 2, totalViews: 112 })
  })
})

describe('GET /api/author/finance', () => {
  it('reports completed sales by work and episode, with the price that was paid', async () => {
    const authorId = await fx.createAuthor()
    const alpha = await work(authorId, 'Альфа', 2)
    const beta = await work(authorId, 'Бета')
    const other = await work(await fx.createAuthor(), 'Чужий')
    await pool.query('UPDATE author_profile SET earned_coins = 75 WHERE user_id = $1', [authorId])
    const noon = '2026-05-10T09:00:00Z'
    await sale(beta.episodeIds[0]!, 30, noon)
    await sale(alpha.episodeIds[1]!, 10, noon)
    await sale(alpha.episodeIds[0]!, 10, noon)
    await sale(alpha.episodeIds[0]!, 25, noon)
    await sale(alpha.episodeIds[0]!, 99, noon, 'failed')
    await sale(alpha.episodeIds[0]!, 99, noon, 'pending')
    await sale(other.episodeIds[0]!, 50, noon)
    await pool.query('UPDATE episode SET is_hidden = true WHERE id = $1', [alpha.episodeIds[1]])

    const response = await get('/api/author/finance?from=2026-05-01&to=2026-05-31', authorId)

    expect(response.status).toBe(200)
    const row = (comicId: number, comicTitle: string, episodeId: number, episodeNumber: number) => ({
      comicId,
      comicTitle,
      episodeId,
      episodeNumber,
      episodeTitle: `Частина ${episodeNumber}`,
    })
    expect(response.body).toEqual({
      balance: 75,
      from: '2026-05-01',
      to: '2026-05-31',
      rows: [
        { ...row(alpha.comicId, 'Альфа', alpha.episodeIds[0]!, 1), sales: 2, coins: 35 },
        { ...row(alpha.comicId, 'Альфа', alpha.episodeIds[1]!, 2), sales: 1, coins: 10 },
        { ...row(beta.comicId, 'Бета', beta.episodeIds[0]!, 1), sales: 1, coins: 30 },
      ],
      totalSales: 4,
      totalCoins: 75,
    })
  })

  // Kyiv is UTC+3 in summer and UTC+2 in winter.
  it.each([
    ['2026-06-15', '2026-06-14T21:00:00Z', '2026-06-15T20:59:59Z', '2026-06-14T20:59:59Z', '2026-06-15T21:00:00Z'],
    ['2026-01-15', '2026-01-14T22:00:00Z', '2026-01-15T21:59:59Z', '2026-01-14T21:59:59Z', '2026-01-15T22:00:00Z'],
  ])('takes the days by the clock of Kyiv (%s)', async (day, first, last, before, after) => {
    const authorId = await fx.createAuthor()
    const { episodeIds } = await work(authorId, 'Межі')
    await sale(episodeIds[0]!, 1, first)
    await sale(episodeIds[0]!, 2, last)
    await sale(episodeIds[0]!, 40, before)
    await sale(episodeIds[0]!, 50, after)

    const response = await get(`/api/author/finance?from=${day}&to=${day}`, authorId)

    expect(response.body).toMatchObject({ totalSales: 2, totalCoins: 3 })
  })

  it('shows what a real purchase brought', async () => {
    const authorId = await fx.createAuthor()
    const { episodeIds, comicId } = await work(authorId, 'Покупка')
    const buyerId = await fx.createBuyer(100)
    const bought = await request(app)
      .post(`/api/comics/${comicId}/episodes/1/purchase`)
      .set('Authorization', fx.bearer(buyerId))
      .send({ expectedPrice: 10 })
    expect(bought.status).toBe(200)

    const response = await get('/api/author/finance', authorId)

    expect(response.body).toMatchObject({ balance: 10, totalSales: 1, totalCoins: 10 })
    expect(response.body.rows).toMatchObject([{ episodeId: episodeIds[0], sales: 1, coins: 10 }])
    expect(response.body).toMatchObject(reportPeriod({}))
  })

  it('is empty without sales', async () => {
    const response = await get('/api/author/finance', await fx.createAuthor())

    expect(response.body).toMatchObject({ balance: 0, rows: [], totalSales: 0, totalCoins: 0 })
  })

  it.each([
    ['from=2026-13-01', 'from'],
    ['to=31.05.2026', 'to'],
    ['to=2026-02-30', 'to'],
    ['from=0000-01-01', 'from'],
    ['from=2026-01-01&from=2026-02-01', 'from'],
    ['from=2026-05-02&to=2026-05-01', 'from'],
  ])('refuses %s', async (query, field) => {
    const response = await get(`/api/author/finance?${query}`, await fx.createAuthor())

    expect(response.status).toBe(400)
    expect(Object.keys(response.body.error.fields)).toEqual([field])
  })
})

describe('the default period of the report', () => {
  it('is the last 30 days up to today in Kyiv', () => {
    // 22:30 UTC on 8 June is already 9 June in Kyiv.
    expect(reportPeriod({}, new Date('2026-06-08T22:30:00Z'))).toEqual({ from: '2026-05-11', to: '2026-06-09' })
  })

  it('ends at the day that is given, or starts at it', () => {
    const now = new Date('2026-06-09T12:00:00Z')
    expect(reportPeriod({ to: '2026-03-01' }, now)).toEqual({ from: '2026-01-31', to: '2026-03-01' })
    expect(reportPeriod({ from: '2026-01-01' }, now)).toEqual({ from: '2026-01-01', to: '2026-06-09' })
  })
})

describe('/api/author/profile', () => {
  it('starts empty', async () => {
    const response = await get('/api/author/profile', await fx.createAuthor())

    expect(response.body).toEqual({ bio: '', socialLinks: [] })
  })

  it('stores the text and the links, and readers see them under «Про автора»', async () => {
    const authorId = await fx.createAuthor()
    const { comicId } = await work(authorId, 'Профіль')

    const saved = await patchProfile(authorId, {
      bio: '  Малюю комікси.\r\nI also write 🎨  ',
      socialLinks: [' https://example.com/me ', '', 'HTTP://Example.org', 'https://example.com/me'],
    })

    const expected = {
      bio: 'Малюю комікси.\nI also write 🎨',
      socialLinks: ['https://example.com/me', 'http://example.org/'],
    }
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual(expected)
    expect((await get('/api/author/profile', authorId)).body).toEqual(expected)
    expect((await get(`/api/comics/${comicId}`)).body.author).toMatchObject(expected)
  })

  it('changes only what is sent, and an empty value clears', async () => {
    const authorId = await fx.createAuthor({ bio: 'Було', socialLinks: 'https://example.com/a' })
    const other = await fx.createAuthor({ bio: 'Інший' })

    expect((await patchProfile(authorId, { bio: 'Стало' })).body).toEqual({
      bio: 'Стало',
      socialLinks: ['https://example.com/a'],
    })
    expect((await patchProfile(authorId, { socialLinks: [] })).body).toEqual({ bio: 'Стало', socialLinks: [] })
    expect((await patchProfile(authorId, { bio: '' })).body).toEqual({ bio: '', socialLinks: [] })
    const row = await pool.query('SELECT bio, social_links FROM author_profile WHERE user_id = $1', [authorId])
    expect(row.rows[0]).toEqual({ bio: null, social_links: null })
    expect((await get('/api/author/profile', other)).body.bio).toBe('Інший')
  })

  it.each([
    ['a too long text', { bio: 'а'.repeat(1001) }, 'bio'],
    ['a control character', { bio: 'a\u0000b' }, 'bio'],
    ['a script link', { socialLinks: ['javascript:alert(1)'] }, 'socialLinks'],
    ['plain words', { socialLinks: ['my page'] }, 'socialLinks'],
    ['two links in one field', { socialLinks: ['https://a.example,https://b.example'] }, 'socialLinks'],
    ['six links', { socialLinks: [1, 2, 3, 4, 5, 6].map((n) => `https://example.com/${n}`) }, 'socialLinks'],
    ['too many characters of links', { socialLinks: [`https://example.com/${'a'.repeat(500)}`] }, 'socialLinks'],
    ['a text instead of a list', { socialLinks: 'https://example.com' }, 'socialLinks'],
  ])('refuses %s and keeps the old profile', async (_case, body, field) => {
    const authorId = await fx.createAuthor({ bio: 'Було' })

    const response = await patchProfile(authorId, body)

    expect(response.status).toBe(400)
    expect(response.body.error.fields[field]).toEqual(expect.any(String))
    expect((await get('/api/author/profile', authorId)).body).toEqual({ bio: 'Було', socialLinks: [] })
  })
})
