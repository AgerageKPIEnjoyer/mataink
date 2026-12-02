// GET /api/coin-packages, POST /api/payments/top-up and GET /api/payments/:id.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS, paymentConfig } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let logLines: string[]
let userId: number

beforeEach(async () => {
  await fx.reset()
  userId = await fx.createUser()
  ;({ app, logLines } = createTestApp(pool))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const topUp = (body: unknown, authorization?: string, target: Express = app) => {
  const req = request(target).post('/api/payments/top-up')
  return (authorization ? req.set('Authorization', authorization) : req).send(body as object)
}

describe('GET /api/coin-packages', () => {
  it('shows a guest the active packages with their prices, marking the popular one', async () => {
    const res = await request(app).get('/api/coin-packages')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      paymentMode: 'sandbox',
      packages: [
        { id: await fx.packageId(100), coins: 100, priceUah: 50, popular: false },
        { id: await fx.packageId(500), coins: 500, priceUah: 200, popular: true },
        { id: await fx.packageId(1000), coins: 1000, priceUah: 350, popular: false },
      ],
    })
  })

  it('hides inactive packages', async () => {
    const hidden = await fx.createPackage(7, 7, false)

    const res = await request(app).get('/api/coin-packages')

    expect(res.body.packages.map((item: { id: number }) => item.id)).not.toContain(hidden)
    expect(res.body.packages).toHaveLength(3)
  })

  it('says when payments are not emulated', async () => {
    const live = createTestApp(pool, { config: { payment: { ...paymentConfig, sandbox: false } } }).app

    expect((await request(live).get('/api/coin-packages')).body.paymentMode).toBe('live')
  })
})

describe('POST /api/payments/top-up', () => {
  it('creates a pending payment with the coins and the price of the server, and credits nothing yet', async () => {
    const packageId = await fx.packageId(500)

    // Amounts sent by the client are ignored (ТЗ 4.2.1-01).
    const res = await topUp(
      { packageId, method: 'google_pay', coins: 999999, amountUah: 1, price: 0, status: 'completed' },
      fx.bearer(userId),
    )

    expect(res.status).toBe(201)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual({
      transactionId: expect.any(Number),
      status: 'pending',
      providerPaymentId: expect.stringMatching(/^sbx_/),
    })
    expect(await fx.operationsOf(userId)).toEqual([
      {
        type: 'top_up',
        status: 'pending',
        coins: 500,
        amountUah: 200,
        packageId,
        episodeId: null,
        providerPaymentId: res.body.providerPaymentId,
      },
    ])
    expect(await fx.balanceOf(userId)).toBe(0)
  })

  it('logs only identifiers and amounts', async () => {
    const res = await topUp({ packageId: await fx.packageId(100), method: 'apple_pay' }, fx.bearer(userId))

    const line = logLines.find((entry) => entry.includes('payment_created'))!
    expect(JSON.parse(line)).toEqual({
      time: expect.any(String),
      level: 'info',
      event: 'payment_created',
      userId,
      transactionId: res.body.transactionId,
      providerPaymentId: res.body.providerPaymentId,
      coins: 100,
    })
    expect(logLines.join('\n')).not.toContain('@example.com')
  })

  it('rejects a package that does not exist or is not sold', async () => {
    for (const packageId of [999999, await fx.createPackage(7, 7, false)]) {
      const res = await topUp({ packageId, method: 'google_pay' }, fx.bearer(userId))
      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('PACKAGE_NOT_FOUND')
    }
    expect(await fx.operationsOf(userId)).toEqual([])
  })

  it('rejects malformed input', async () => {
    const valid = await fx.packageId(100)
    const bodies = [
      {},
      { method: 'google_pay' },
      { packageId: -1, method: 'google_pay' },
      { packageId: 0, method: 'google_pay' },
      { packageId: 1.5, method: 'google_pay' },
      { packageId: String(valid), method: 'google_pay' },
      { packageId: 3_000_000_000, method: 'google_pay' },
      { packageId: valid },
      { packageId: valid, method: 'card' },
    ]
    for (const body of bodies) {
      const res = await topUp(body, fx.bearer(userId))
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect(await fx.operationsOf(userId)).toEqual([])
  })

  it('is closed to guests and moderators', async () => {
    const body = { packageId: await fx.packageId(100), method: 'google_pay' }
    const moderator = await fx.moderatorId()

    expect((await topUp(body)).status).toBe(401)
    const res = await topUp(body, fx.bearer(moderator, 'moderator'))
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('FORBIDDEN')
    expect(await fx.operationsOf(moderator)).toEqual([])
  })

  it('is limited per user', async () => {
    const limited = createTestApp(pool, { rateLimits: { ...NO_RATE_LIMITS, topUp: { windowMs: 60_000, limit: 2 } } }).app
    const body = { packageId: await fx.packageId(100), method: 'google_pay' }
    const other = await fx.createUser()

    await topUp(body, fx.bearer(userId), limited)
    await topUp(body, fx.bearer(userId), limited)

    expect((await topUp(body, fx.bearer(userId), limited)).status).toBe(429)
    expect((await topUp(body, fx.bearer(other), limited)).status).toBe(201)
  })
})

describe('GET /api/payments/:id', () => {
  const status = (id: number | string, authorization?: string) => {
    const req = request(app).get(`/api/payments/${id}`)
    return authorization ? req.set('Authorization', authorization) : req
  }

  it('shows the owner the state of a payment', async () => {
    const payment = await fx.createPendingTopUp(userId, 1000)

    const res = await status(payment.id, fx.bearer(userId))

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ id: payment.id, status: 'pending', coins: 1000 })
  })

  it('answers 404 to anyone else, and for what is not a top-up', async () => {
    const payment = await fx.createPendingTopUp(userId)
    const ownerId = await fx.createAuthor()
    const comicId = await fx.createComic({ ownerId })
    const episodeId = await fx.createEpisode({ comicId, number: 1, price: 10 })
    const purchase = await pool.query<{ id: number }>(
      `INSERT INTO fin_transaction (user_id, type, coins, episode_id, status)
       VALUES ($1, 'purchase', -10, $2, 'completed') RETURNING id::int AS id`,
      [userId, episodeId],
    )

    expect((await status(payment.id, fx.bearer(await fx.createUser()))).status).toBe(404)
    expect((await status(purchase.rows[0]!.id, fx.bearer(userId))).status).toBe(404)
    expect((await status(999999, fx.bearer(userId))).status).toBe(404)
    expect((await status('abc', fx.bearer(userId))).status).toBe(404)
  })

  it('is closed to guests and moderators', async () => {
    const payment = await fx.createPendingTopUp(userId)

    expect((await status(payment.id)).status).toBe(401)
    expect((await status(payment.id, fx.bearer(await fx.moderatorId(), 'moderator'))).status).toBe(403)
  })
})
