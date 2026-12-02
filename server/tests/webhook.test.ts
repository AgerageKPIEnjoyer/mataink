// POST /api/payments/webhook: the signature, and crediting a payment at most once (ТЗ 4.1.4-15).
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool, paymentConfig } from './testApp.js'
import { eventBody, nowSeconds, sendWebhook, signedWebhook } from './webhookClient.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let logLines: string[]
let userId: number
let payment: { id: number; providerPaymentId: string }

beforeEach(async () => {
  await fx.reset()
  userId = await fx.createBuyer(40)
  payment = await fx.createPendingTopUp(userId, 500)
  ;({ app, logLines } = createTestApp(pool))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const statusOfPayment = async () => (await fx.operationsOf(userId))[0]!.status

const expectUntouched = async () => {
  expect(await statusOfPayment()).toBe('pending')
  expect(await fx.balanceOf(userId)).toBe(40)
  expect(await fx.notificationsOf(userId)).toEqual([])
}

const events = () => logLines.map((line) => (JSON.parse(line) as { event: string }).event)

describe('a successful payment', () => {
  it('completes the transaction, credits the coins and writes a notification', async () => {
    const res = await sendWebhook(app, eventBody(payment.providerPaymentId))

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ received: true })
    expect(await statusOfPayment()).toBe('completed')
    expect(await fx.balanceOf(userId)).toBe(540)
    expect(await fx.notificationsOf(userId)).toEqual([
      { type: 'payment', message: 'Баланс поповнено на 500 монет', isRead: false },
    ])
    expect(events()).toEqual(['payment_webhook_accepted', 'payment_credited'])
  })

  it('is verified over the exact bytes that were sent', async () => {
    const body = `{ "status" : "succeeded",\n  "providerPaymentId":"${payment.providerPaymentId}" }`

    expect((await sendWebhook(app, body)).status).toBe(200)
    expect(await fx.balanceOf(userId)).toBe(540)
  })

  it('is not credited again when the message is replayed', async () => {
    const message = signedWebhook(eventBody(payment.providerPaymentId))
    const send = () =>
      request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Timestamp', message.timestamp)
        .set('X-Signature', message.signature)
        .send(message.body)

    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(200)

    expect(await fx.balanceOf(userId)).toBe(540)
    expect(await fx.notificationsOf(userId)).toHaveLength(1)
    expect(events()).toContain('payment_webhook_duplicate')
  })

  it('is credited once when copies of the message arrive at the same moment', async () => {
    const body = eventBody(payment.providerPaymentId)

    const results = await Promise.all(Array.from({ length: 10 }, () => sendWebhook(app, body)))

    expect(results.map((res) => res.status)).toEqual(Array(10).fill(200))
    expect(await fx.balanceOf(userId)).toBe(540)
    expect(await fx.notificationsOf(userId)).toHaveLength(1)
    expect(events().filter((event) => event === 'payment_credited')).toHaveLength(1)
  })
})

describe('a failed payment', () => {
  it('marks the transaction failed, leaves the balance and writes a notification', async () => {
    const res = await sendWebhook(app, eventBody(payment.providerPaymentId, 'failed'))

    expect(res.status).toBe(200)
    expect(await statusOfPayment()).toBe('failed')
    expect(await fx.balanceOf(userId)).toBe(40)
    expect(await fx.notificationsOf(userId)).toEqual([
      { type: 'payment', message: 'Не вдалося поповнити баланс на 500 монет: оплату відхилено', isRead: false },
    ])
    expect(events()).toContain('payment_failed')
  })

  it('stays failed when success is reported afterwards', async () => {
    await sendWebhook(app, eventBody(payment.providerPaymentId, 'failed'))

    expect((await sendWebhook(app, eventBody(payment.providerPaymentId))).status).toBe(200)

    expect(await statusOfPayment()).toBe('failed')
    expect(await fx.balanceOf(userId)).toBe(40)
  })
})

describe('refused messages', () => {
  const refused = async (res: { status: number; body: { error: { code: string } } }) => {
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('INVALID_SIGNATURE')
    await expectUntouched()
  }

  it('signed with another secret', async () => {
    await refused(await sendWebhook(app, eventBody(payment.providerPaymentId), { secret: 'x'.repeat(40) }))
  })

  it('with a signature that is not a signature', async () => {
    for (const signature of ['abc', 'z'.repeat(64), '0'.repeat(64)]) {
      await refused(await sendWebhook(app, eventBody(payment.providerPaymentId), { signature }))
    }
  })

  it('without the headers', async () => {
    await refused(
      await request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .send(eventBody(payment.providerPaymentId)),
    )
  })

  it('with a body changed after signing', async () => {
    const signed = eventBody(payment.providerPaymentId, 'failed')

    await refused(await sendWebhook(app, signed, { sentBody: eventBody(payment.providerPaymentId, 'succeeded') }))
  })

  it('with a timestamp changed after signing', async () => {
    const message = signedWebhook(eventBody(payment.providerPaymentId))

    await refused(
      await request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Timestamp', String(Number(message.timestamp) + 1))
        .set('X-Signature', message.signature)
        .send(message.body),
    )
  })

  it('older than five minutes, or from five minutes in the future', async () => {
    for (const timestamp of [nowSeconds() - 301, nowSeconds() + 310]) {
      await refused(await sendWebhook(app, eventBody(payment.providerPaymentId), { timestamp }))
    }
  })

  it('accepts a message a few minutes old', async () => {
    const res = await sendWebhook(app, eventBody(payment.providerPaymentId), { timestamp: nowSeconds() - 240 })

    expect(res.status).toBe(200)
  })

  it('about an unknown payment, with 404', async () => {
    const res = await sendWebhook(app, eventBody('sbx_unknown'))

    expect(res.status).toBe(404)
    expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'Ресурс не знайдено' })
    expect(events()).toEqual(['payment_webhook_unknown'])
    await expectUntouched()
  })

  it('authentic but meaningless, with 400', async () => {
    for (const body of ['not json', '{}', JSON.stringify({ providerPaymentId: payment.providerPaymentId, status: 'ok' })]) {
      const res = await sendWebhook(app, body)
      expect(res.status, body).toBe(400)
    }
    await expectUntouched()
  })

  it('larger than 10 KB, with 413', async () => {
    const res = await sendWebhook(app, JSON.stringify({ providerPaymentId: 'x'.repeat(11_000), status: 'succeeded' }))

    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE')
    await expectUntouched()
  })
})

describe('the log', () => {
  it('never contains the secret, a signature or a message body', async () => {
    const body = eventBody(payment.providerPaymentId)
    const good = signedWebhook(body)
    const bad = signedWebhook(body, { secret: 'x'.repeat(40) })
    const unknown = signedWebhook(eventBody('sbx_unknown'))
    for (const message of [bad, good, good, unknown]) {
      await request(app)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Timestamp', message.timestamp)
        .set('X-Signature', message.signature)
        .send(message.body)
    }

    const log = logLines.join('\n')
    expect(events()).toEqual([
      'payment_webhook_rejected',
      'payment_webhook_accepted',
      'payment_credited',
      'payment_webhook_duplicate',
      'payment_webhook_unknown',
    ])
    expect(log).not.toContain(paymentConfig.webhookSecret)
    for (const message of [good, bad, unknown]) {
      expect(log).not.toContain(message.signature)
    }
    expect(log).not.toContain('succeeded')
    expect(log).not.toContain('@example.com')
  })
})
