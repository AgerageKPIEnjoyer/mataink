// GET /api/transactions: the user's own financial operations (ТЗ 4.1.4-07, JSON shape of 4.5.2-01).
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let userId: number

beforeEach(async () => {
  await fx.reset()
  userId = await fx.createUser()
  app = createTestApp(pool).app
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const history = (query = '', authorization: string | null = fx.bearer(userId)) => {
  const req = request(app).get(`/api/transactions${query}`)
  return authorization ? req.set('Authorization', authorization) : req
}

const setTime = (id: number, createdAt: string) =>
  pool.query('UPDATE fin_transaction SET created_at = $2 WHERE id = $1', [id, createdAt])

describe('GET /api/transactions', () => {
  it('describes top-ups and purchases, newest first', async () => {
    const ownerId = await fx.createAuthor()
    const comicId = await fx.createComic({ ownerId, title: 'Ascend' })
    const episodeId = await fx.createEpisode({ comicId, number: 2, title: 'Shadows', price: 10, isHidden: true })
    const topUp = await fx.createPendingTopUp(userId, 100)
    const purchase = await pool.query<{ id: number }>(
      `INSERT INTO fin_transaction (user_id, type, coins, episode_id, status)
       VALUES ($1, 'purchase', -10, $2, 'completed') RETURNING id::int AS id`,
      [userId, episodeId],
    )
    await setTime(topUp.id, '2026-04-20T10:00:00Z')
    await setTime(purchase.rows[0]!.id, '2026-04-24T10:00:00Z')

    const res = await history()

    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual({
      page: 1,
      pageSize: 10,
      total: 2,
      totalPages: 1,
      items: [
        {
          id: purchase.rows[0]!.id,
          type: 'purchase',
          status: 'completed',
          createdAt: '2026-04-24T10:00:00.000Z',
          coins: -10,
          amountUah: null,
          episodeId,
          episode: { number: 2, title: 'Shadows' },
          comic: { id: comicId, title: 'Ascend' },
        },
        {
          id: topUp.id,
          type: 'top_up',
          status: 'pending',
          createdAt: '2026-04-20T10:00:00.000Z',
          coins: 100,
          amountUah: 50,
          episodeId: null,
          episode: null,
          comic: null,
        },
      ],
    })
  })

  it('shows only the own operations', async () => {
    await fx.createPendingTopUp(await fx.createUser())
    const own = await fx.createPendingTopUp(userId)

    const res = await history()

    expect(res.body.total).toBe(1)
    expect(res.body.items.map((item: { id: number }) => item.id)).toEqual([own.id])
  })

  it('pages by ten, and keeps the total past the end', async () => {
    const ids: number[] = []
    for (let day = 1; day <= 12; day += 1) {
      const payment = await fx.createPendingTopUp(userId, 100)
      await setTime(payment.id, `2026-04-${String(day).padStart(2, '0')}T10:00:00Z`)
      ids.unshift(payment.id)
    }
    const page = async (query: string) => {
      const { body } = await history(query)
      return { ...body, items: body.items.map((item: { id: number }) => item.id) }
    }

    expect(await page('')).toMatchObject({ page: 1, total: 12, totalPages: 2, items: ids.slice(0, 10) })
    expect(await page('?page=2')).toMatchObject({ page: 2, total: 12, items: ids.slice(10) })
    expect(await page('?page=3')).toMatchObject({ page: 3, total: 12, totalPages: 2, items: [] })
  })

  it('is empty for a new reader', async () => {
    expect((await history()).body).toEqual({ items: [], page: 1, pageSize: 10, total: 0, totalPages: 0 })
  })

  it('rejects an invalid page', async () => {
    for (const query of ['?page=0', '?page=-1', '?page=abc', '?page=1.5']) {
      expect((await history(query)).status, query).toBe(400)
    }
  })

  it('is closed to guests and moderators', async () => {
    expect((await history('', null)).status).toBe(401)
    expect((await history('', fx.bearer(await fx.moderatorId(), 'moderator'))).status).toBe(403)
  })
})
