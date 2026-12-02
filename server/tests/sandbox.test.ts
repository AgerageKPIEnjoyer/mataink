// The emulated gateway: POST /api/sandbox/payments/:providerPaymentId/complete sends a signed webhook to the API
// over real HTTP, so these tests run the application on a real port.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool, paymentConfig } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
const server: Server = createServer()
let logLines: string[]
let userId: number

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const test = createTestApp(pool, {
    config: { payment: { ...paymentConfig, webhookBaseUrl: `http://127.0.0.1:${port}` } },
  })
  logLines = test.logLines
  server.on('request', test.app)
})

beforeEach(async () => {
  await fx.reset()
  userId = await fx.createUser()
  logLines.length = 0
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await fx.reset()
  await pool.end()
})

const createPayment = async (coins: number) => {
  const res = await request(server)
    .post('/api/payments/top-up')
    .set('Authorization', fx.bearer(userId))
    .send({ packageId: await fx.packageId(coins), method: 'google_pay' })
  return res.body as { transactionId: number; providerPaymentId: string }
}

const complete = (providerPaymentId: string, body: unknown, authorization?: string) => {
  const req = request(server).post(`/api/sandbox/payments/${providerPaymentId}/complete`)
  return (authorization ? req.set('Authorization', authorization) : req).send(body as object)
}

const paymentStatus = async (id: number) =>
  (await request(server).get(`/api/payments/${id}`).set('Authorization', fx.bearer(userId))).body.status

describe('the whole chain: create, complete, webhook, balance', () => {
  it('credits a successful payment', async () => {
    const payment = await createPayment(500)

    const res = await complete(payment.providerPaymentId, { outcome: 'succeeded' }, fx.bearer(userId))

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ delivered: true })
    expect(await paymentStatus(payment.transactionId)).toBe('completed')
    expect(await fx.balanceOf(userId)).toBe(500)
    expect(await fx.notificationsOf(userId)).toHaveLength(1)
    expect(logLines.join('\n')).toContain('payment_credited')
    expect(logLines.join('\n')).not.toContain(paymentConfig.webhookSecret)
  })

  it('records a failed payment without crediting', async () => {
    const payment = await createPayment(100)

    await complete(payment.providerPaymentId, { outcome: 'failed' }, fx.bearer(userId))

    expect(await paymentStatus(payment.transactionId)).toBe('failed')
    expect(await fx.balanceOf(userId)).toBe(0)
  })

  it('credits once however often it is repeated', async () => {
    const payment = await createPayment(100)

    await Promise.all(
      Array.from({ length: 5 }, () => complete(payment.providerPaymentId, { outcome: 'succeeded' }, fx.bearer(userId))),
    )

    expect(await fx.balanceOf(userId)).toBe(100)
  })
})

describe('who may complete a payment', () => {
  it('only the reader who made it', async () => {
    const payment = await createPayment(100)
    const body = { outcome: 'succeeded' }

    expect((await complete(payment.providerPaymentId, body)).status).toBe(401)
    expect((await complete(payment.providerPaymentId, body, fx.bearer(await fx.createUser()))).status).toBe(404)
    expect((await complete(payment.providerPaymentId, body, fx.bearer(await fx.moderatorId(), 'moderator'))).status).toBe(403)
    expect((await complete('sbx_unknown', body, fx.bearer(userId))).status).toBe(404)
    expect((await complete('bad%20id', body, fx.bearer(userId))).status).toBe(404)
    expect(await paymentStatus(payment.transactionId)).toBe('pending')
    expect(await fx.balanceOf(userId)).toBe(0)
  })

  it('needs a known outcome', async () => {
    const payment = await createPayment(100)

    for (const body of [{}, { outcome: 'refunded' }]) {
      expect((await complete(payment.providerPaymentId, body, fx.bearer(userId))).status).toBe(400)
    }
  })
})

describe('outside the sandbox mode', () => {
  it('the route does not exist', async () => {
    const live = createTestApp(pool, { config: { payment: { ...paymentConfig, sandbox: false } } }).app
    const payment = await fx.createPendingTopUp(userId)

    const res = await request(live)
      .post(`/api/sandbox/payments/${payment.providerPaymentId}/complete`)
      .set('Authorization', fx.bearer(userId))
      .send({ outcome: 'succeeded' })

    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
    expect((await fx.operationsOf(userId))[0]!.status).toBe('pending')
  })
})

describe('when the webhook cannot be delivered', () => {
  it('answers 502 and leaves the payment pending', async () => {
    // paymentConfig points at a port where nothing listens.
    const broken = createTestApp(pool)
    const payment = await fx.createPendingTopUp(userId)

    const res = await request(broken.app)
      .post(`/api/sandbox/payments/${payment.providerPaymentId}/complete`)
      .set('Authorization', fx.bearer(userId))
      .send({ outcome: 'succeeded' })

    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('PAYMENT_GATEWAY_ERROR')
    expect((await fx.operationsOf(userId))[0]!.status).toBe('pending')
    expect(await fx.balanceOf(userId)).toBe(0)
    expect(broken.logLines.join('\n')).toContain('payment_delivery_failed')
  })
})
