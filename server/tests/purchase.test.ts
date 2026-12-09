// POST /api/comics/:comicId/episodes/:number/purchase: one atomic, idempotent transaction (ТЗ 4.1.4-14).
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let logLines: string[]
let authorId: number
let comicId: number
let episodeId: number
let buyerId: number

beforeEach(async () => {
  await fx.reset()
  authorId = await fx.createAuthor()
  comicId = await fx.createComic({ ownerId: authorId })
  episodeId = await fx.createEpisode({ comicId, number: 1, price: 10 })
  buyerId = await fx.createBuyer(100)
  ;({ app, logLines } = createTestApp(pool))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

interface BuyOptions {
  number?: number | string
  comic?: number
  userId?: number | null
  body?: unknown
  target?: Express
}

const buy = ({ number = 1, comic = comicId, userId = buyerId, body = { expectedPrice: 10 }, target = app }: BuyOptions = {}) => {
  const req = request(target).post(`/api/comics/${comic}/episodes/${number}/purchase`)
  return (userId === null ? req : req.set('Authorization', fx.bearer(userId))).send(body as object)
}

const read = (userId: number, number = 1) =>
  request(app).get(`/api/comics/${comicId}/episodes/${number}`).set('Authorization', fx.bearer(userId))

/** Balance, access, ledger and earnings are exactly as before any purchase. */
const expectNothingCharged = async (balance = 100, userId = buyerId) => {
  expect(await fx.balanceOf(userId)).toBe(balance)
  expect(await fx.operationsOf(userId)).toEqual([])
  expect((await fx.accessOf(userId, episodeId))?.purchased ?? false).toBe(false)
  expect(await fx.earnedBy(authorId)).toBe(0)
}

describe('a purchase', () => {
  it('debits the price, records it, grants access and credits the author', async () => {
    const res = await buy()

    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual({ purchased: true, alreadyPurchased: false, balance: 90 })
    expect(await fx.balanceOf(buyerId)).toBe(90)
    expect(await fx.operationsOf(buyerId)).toEqual([
      {
        type: 'purchase',
        status: 'completed',
        coins: -10,
        amountUah: null,
        packageId: null,
        episodeId,
        providerPaymentId: null,
      },
    ])
    expect(await fx.accessOf(buyerId, episodeId)).toMatchObject({ purchased: true, pricePaid: 10 })
    expect(await fx.earnedBy(authorId)).toBe(10)
    // Only the buyer is told, in the app (see purchaseNotification.test.ts); the author gets nothing.
    expect(await fx.notificationsOf(buyerId)).toHaveLength(1)
    expect(await fx.notificationsOf(authorId)).toEqual([])
  })

  it('opens the pages in the reader and marks the episode as purchased', async () => {
    expect((await read(buyerId)).body.locked).toBe(true)

    await buy()

    const reading = await read(buyerId)
    expect(reading.body.locked).toBe(false)
    expect(reading.body.pages).toHaveLength(3)
    const list = await request(app).get(`/api/comics/${comicId}/episodes`).set('Authorization', fx.bearer(buyerId))
    expect(list.body.items[0].purchased).toBe(true)
  })

  it('may spend the whole balance', async () => {
    await fx.setBalance(buyerId, 10)

    expect((await buy()).body.balance).toBe(0)
  })

  it('keeps the view and the like of an existing row', async () => {
    await fx.like(buyerId, episodeId)
    await pool.query('UPDATE reader_episode SET last_viewed_at = now() WHERE user_id = $1', [buyerId])

    const res = await buy()

    expect(res.body.alreadyPurchased).toBe(false)
    expect(await fx.accessOf(buyerId, episodeId)).toEqual({ purchased: true, pricePaid: 10, liked: true, viewed: true })
    expect(await fx.balanceOf(buyerId)).toBe(90)
  })

  it('is possible for an approved episode and for another author', async () => {
    await fx.createEpisode({ comicId, number: 2, price: 25, status: 'approved' })
    const otherAuthor = await fx.createAuthor()
    await fx.setBalance(otherAuthor, 30)

    const res = await buy({ number: 2, userId: otherAuthor, body: { expectedPrice: 25 } })

    expect(res.body).toMatchObject({ purchased: true, balance: 5 })
    expect(await fx.earnedBy(authorId)).toBe(25)
  })

  it('is logged with identifiers and amounts only', async () => {
    await buy()
    await fx.setBalance(buyerId, 0)
    await fx.createEpisode({ comicId, number: 2, price: 10 })
    await buy({ number: 2 })
    await pool.query('UPDATE comic SET purchases_blocked = true WHERE id = $1', [comicId])
    await buy({ number: 2 })

    const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(entries.map((entry) => entry.event)).toEqual(['purchase_completed', 'purchase_insufficient', 'purchase_blocked'])
    expect(entries[0]).toMatchObject({ userId: buyerId, coins: 10, transactionId: expect.any(Number) })
    expect(logLines.join('\n')).not.toContain('@example.com')
  })
})

describe('protection against a double charge', () => {
  it('reports a repeated request as already bought', async () => {
    await buy()

    const res = await buy()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ purchased: true, alreadyPurchased: true, balance: 90 })
    expect(await fx.operationsOf(buyerId)).toHaveLength(1)
    expect(await fx.earnedBy(authorId)).toBe(10)
  })

  it('keeps a retry successful after the price changed, purchases were blocked or the episode was hidden', async () => {
    await buy()
    await pool.query('UPDATE episode SET price = 90, is_hidden = true WHERE id = $1', [episodeId])
    await pool.query('UPDATE comic SET purchases_blocked = true, is_hidden = true WHERE id = $1', [comicId])

    const res = await buy()

    expect(res.body).toEqual({ purchased: true, alreadyPurchased: true, balance: 90 })
    expect((await read(buyerId)).body.locked).toBe(false)
  })

  it('charges once for 20 requests at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => buy()))

    expect(results.map((res) => res.status)).toEqual(Array(20).fill(200))
    expect(results.filter((res) => !res.body.alreadyPurchased)).toHaveLength(1)
    expect(await fx.balanceOf(buyerId)).toBe(90)
    expect(await fx.operationsOf(buyerId)).toHaveLength(1)
    expect(await fx.earnedBy(authorId)).toBe(10)
  })

  it('lets exactly one of two purchases through when the balance covers one', async () => {
    const second = await fx.createEpisode({ comicId, number: 2, price: 10 })
    await fx.setBalance(buyerId, 10)

    const results = await Promise.all([buy({ number: 1 }), buy({ number: 2 })])

    expect(results.map((res) => res.status).sort()).toEqual([200, 402])
    expect(await fx.balanceOf(buyerId)).toBe(0)
    expect(await fx.operationsOf(buyerId)).toHaveLength(1)
    const bought = [await fx.accessOf(buyerId, episodeId), await fx.accessOf(buyerId, second)]
    expect(bought.filter((row) => row?.purchased)).toHaveLength(1)
    expect(await fx.earnedBy(authorId)).toBe(10)
  })

  it('adds up the earnings of many buyers buying at once', async () => {
    const buyers: number[] = []
    for (let index = 0; index < 8; index += 1) buyers.push(await fx.createBuyer(10))

    await Promise.all(buyers.map((userId) => buy({ userId })))

    expect(await fx.earnedBy(authorId)).toBe(80)
  })

  it('does not deadlock with the view counter of the same reader and episode', async () => {
    await pool.query("UPDATE episode SET access_type = 'free', price = NULL WHERE id = $1", [episodeId])
    const second = await fx.createEpisode({ comicId, number: 2, price: 10 })
    const view = () =>
      request(app).post(`/api/comics/${comicId}/episodes/1/view`).set('Authorization', fx.bearer(buyerId)).send()

    const results = await Promise.all([view(), buy({ number: 2 }), view(), buy({ number: 2 })])

    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200])
    expect((await fx.accessOf(buyerId, second))?.purchased).toBe(true)
    expect(await fx.balanceOf(buyerId)).toBe(90)
  })
})

describe('refusals', () => {
  it('402 with the missing amount when the balance is too small, changing nothing', async () => {
    await fx.setBalance(buyerId, 3)

    const res = await buy()

    expect(res.status).toBe(402)
    expect(res.body.error).toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
      details: { required: 10, balance: 3, missing: 7 },
    })
    expect(await fx.accessOf(buyerId, episodeId)).toBeNull()
    await expectNothingCharged(3)
  })

  it('409 with the new price when the price is not the expected one, charging nothing', async () => {
    for (const expectedPrice of [7, 11]) {
      const res = await buy({ body: { expectedPrice } })
      expect(res.status).toBe(409)
      expect(res.body.error).toMatchObject({ code: 'PRICE_CHANGED', details: { price: 10 } })
    }
    await expectNothingCharged()
  })

  it('409 when the moderator blocked purchases of the comic', async () => {
    await pool.query('UPDATE comic SET purchases_blocked = true WHERE id = $1', [comicId])

    const res = await buy()

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('PURCHASES_BLOCKED')
    await expectNothingCharged()
  })

  it('409 for a free episode', async () => {
    await fx.createEpisode({ comicId, number: 2 })

    const res = await buy({ number: 2 })

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EPISODE_FREE')
    await expectNothingCharged()
  })

  it('409 for an own episode', async () => {
    await fx.setBalance(authorId, 100)

    const res = await buy({ userId: authorId })

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('OWN_EPISODE')
    await expectNothingCharged(100, authorId)
  })

  it('404 for an episode the reader cannot see', async () => {
    await fx.createEpisode({ comicId, number: 2, price: 10, status: 'draft' })
    await fx.createEpisode({ comicId, number: 3, price: 10, status: 'on_moderation' })
    await fx.createEpisode({ comicId, number: 4, price: 10, status: 'returned' })
    await fx.createEpisode({ comicId, number: 5, price: 10, status: 'approved', publishAt: '2999-01-01' })
    await fx.createEpisode({ comicId, number: 6, price: 10, isHidden: true })
    for (const number of [2, 3, 4, 5, 6, 7, 'abc']) {
      expect((await buy({ number })).status, String(number)).toBe(404)
    }
    for (const hidden of [{ status: 'draft' as const }, { isHidden: true }]) {
      const comic = await fx.createComic({ ownerId: authorId, ...hidden })
      await fx.createEpisode({ comicId: comic, number: 1, price: 10 })
      expect((await buy({ comic })).status).toBe(404)
    }
    await expectNothingCharged()
  })

  it('400 for a missing or impossible expected price', async () => {
    for (const body of [{}, { expectedPrice: 0 }, { expectedPrice: 101 }, { expectedPrice: 1.5 }, { expectedPrice: '10' }]) {
      const res = await buy({ body })
      expect(res.status, JSON.stringify(body)).toBe(400)
    }
    await expectNothingCharged()
  })

  it('401 for a guest and 403 for a moderator', async () => {
    const moderator = await fx.moderatorId()

    expect((await buy({ userId: null })).status).toBe(401)
    const res = await request(app)
      .post(`/api/comics/${comicId}/episodes/1/purchase`)
      .set('Authorization', fx.bearer(moderator, 'moderator'))
      .send({ expectedPrice: 10 })

    expect(res.status).toBe(403)
    expect(await fx.accessOf(moderator, episodeId)).toBeNull()
    await expectNothingCharged()
  })

  it('429 after too many requests of one reader', async () => {
    const limited = createTestApp(pool, { rateLimits: { ...NO_RATE_LIMITS, purchase: { windowMs: 60_000, limit: 1 } } }).app

    await buy({ target: limited })

    expect((await buy({ target: limited })).status).toBe(429)
    expect((await buy({ target: limited, userId: await fx.createBuyer(10) })).status).toBe(200)
  })
})

describe('atomicity', () => {
  it('rolls everything back when the last statement fails', async () => {
    // The author credit is the last statement; this balance makes it overflow the integer column.
    await pool.query('UPDATE author_profile SET earned_coins = 2147483647 WHERE user_id = $1', [authorId])

    const res = await buy()

    expect(res.status).toBe(500)
    expect(res.body.error.code).toBe('INTERNAL_ERROR')
    expect(await fx.balanceOf(buyerId)).toBe(100)
    expect(await fx.accessOf(buyerId, episodeId)).toBeNull()
    expect(await fx.operationsOf(buyerId)).toEqual([])
    expect(await fx.earnedBy(authorId)).toBe(2147483647)
  })
})
