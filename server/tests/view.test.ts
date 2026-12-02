// POST /api/comics/:comicId/episodes/:number/view: the view counter.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let comicId: number
let free: number
let paid: number

beforeEach(async () => {
  await fx.reset()
  const ownerId = await fx.createAuthor()
  comicId = await fx.createComic({ ownerId })
  free = await fx.createEpisode({ comicId, number: 1 })
  paid = await fx.createEpisode({ comicId, number: 2, price: 10 })
  app = createTestApp(pool).app
})

// Leave nothing behind for the other test files, which share this database.
afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const view = (number: number | string, authorization?: string) => {
  const req = request(app).post(`/api/comics/${comicId}/episodes/${number}/view`)
  return authorization ? req.set('Authorization', authorization) : req
}

describe('views of a signed-in reader', () => {
  it('count once per 24 hours', async () => {
    const reader = fx.bearer(await fx.createUser())

    const first = await view(1, reader)
    const second = await view(1, reader)

    expect(first.body).toEqual({ counted: true })
    expect(second.body).toEqual({ counted: false })
    expect(await fx.viewsOf(free)).toBe(1)
  })

  it('count again after 24 hours', async () => {
    const userId = await fx.createUser()
    const reader = fx.bearer(userId)
    await view(1, reader)

    await pool.query("UPDATE reader_episode SET last_viewed_at = now() - interval '23 hours 59 minutes' WHERE user_id = $1", [userId])
    expect((await view(1, reader)).body.counted).toBe(false)

    await pool.query("UPDATE reader_episode SET last_viewed_at = now() - interval '24 hours 1 minute' WHERE user_id = $1", [userId])
    expect((await view(1, reader)).body.counted).toBe(true)
    expect(await fx.viewsOf(free)).toBe(2)
  })

  it('are counted per reader and per episode', async () => {
    const [a, b] = await Promise.all([fx.createUser(), fx.createUser()])
    const other = await fx.createEpisode({ comicId, number: 3 })

    await view(1, fx.bearer(a))
    await view(1, fx.bearer(b))
    await view(3, fx.bearer(a))

    expect(await fx.viewsOf(free)).toBe(2)
    expect(await fx.viewsOf(other)).toBe(1)
  })

  it('are counted once when many requests arrive at the same moment', async () => {
    const reader = fx.bearer(await fx.createUser())

    const responses = await Promise.all(Array.from({ length: 20 }, () => view(1, reader)))

    expect(responses.filter((res) => res.body.counted)).toHaveLength(1)
    expect(await fx.viewsOf(free)).toBe(1)
  })

  it('keep the purchase and the like of the same row', async () => {
    const userId = await fx.createUser()
    await fx.purchase(userId, paid)
    await fx.like(userId, paid)

    expect((await view(2, fx.bearer(userId))).body.counted).toBe(true)

    const { rows } = await pool.query(
      'SELECT purchased_at IS NOT NULL AS purchased, price_paid, is_liked FROM reader_episode WHERE user_id = $1 AND episode_id = $2',
      [userId, paid],
    )
    expect(rows[0]).toEqual({ purchased: true, price_paid: 10, is_liked: true })
  })
})

describe('views of a guest', () => {
  it('are counted on every call: the client sends one per session', async () => {
    await view(1)
    await view(1)
    const third = await view(1)

    expect(third.body).toEqual({ counted: true })
    expect(await fx.viewsOf(free)).toBe(3)
    const rows = await pool.query('SELECT 1 FROM reader_episode')
    expect(rows.rowCount).toBe(0)
  })
})

describe('views that are not counted', () => {
  it('a moderator is not a reader', async () => {
    const moderator = fx.bearer(await fx.moderatorId(), 'moderator')

    expect((await view(1, moderator)).body).toEqual({ counted: false })
    expect(await fx.viewsOf(free)).toBe(0)
    expect((await pool.query('SELECT 1 FROM reader_episode')).rowCount).toBe(0)
  })

  it('a locked episode was not read', async () => {
    const reader = fx.bearer(await fx.createUser())

    expect((await view(2)).body).toEqual({ counted: false })
    expect((await view(2, reader)).body).toEqual({ counted: false })
    expect(await fx.viewsOf(paid)).toBe(0)
    expect((await pool.query('SELECT 1 FROM reader_episode')).rowCount).toBe(0)
  })

  it('a purchased episode is counted', async () => {
    const userId = await fx.createUser()
    await fx.purchase(userId, paid)

    expect((await view(2, fx.bearer(userId))).body).toEqual({ counted: true })
    expect(await fx.viewsOf(paid)).toBe(1)
  })

  it('an episode that is not visible answers 404', async () => {
    await fx.createEpisode({ comicId, number: 3, status: 'draft' })
    await fx.createEpisode({ comicId, number: 4, isHidden: true })

    for (const number of [3, 4, 5, 'abc']) {
      expect((await view(number)).status, String(number)).toBe(404)
    }
  })

  it('an invalid token answers 401', async () => {
    expect((await view(1, 'Bearer garbage')).status).toBe(401)
    expect(await fx.viewsOf(free)).toBe(0)
  })
})

describe('rate limit', () => {
  it('is stricter than for reading', async () => {
    const limited = createTestApp(pool, {
      rateLimits: {
        login: { windowMs: 60_000, limit: 100 },
        register: { windowMs: 60_000, limit: 100 },
        refresh: { windowMs: 60_000, limit: 100 },
        read: { windowMs: 60_000, limit: 100 },
        view: { windowMs: 60_000, limit: 2 },
      },
    }).app
    const send = () => request(limited).post(`/api/comics/${comicId}/episodes/1/view`)

    await send()
    await send()
    const res = await send()

    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('RATE_LIMITED')
    expect(await fx.viewsOf(free)).toBe(2)
  })
})
