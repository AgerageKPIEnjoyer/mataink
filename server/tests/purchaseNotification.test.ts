// The in-app notice a buyer gets for a purchase: written inside the purchase transaction, never e-mailed.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MailClient, OutgoingMail } from '../src/integrations/mail/mailClient.js'
import { createLoggerWithSink } from '../src/logger.js'
import { createUserRepository } from '../src/repositories/userRepository.js'
import { createEmailDelivery } from '../src/services/emailDelivery.js'
import { purchaseMessage } from '../src/services/notificationService.js'
import { auth } from './authorApi.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
const users = createUserRepository(pool)
let app: Express
let authorId: number
let comicId: number
let episodeId: number
let buyerId: number

beforeEach(async () => {
  await fx.reset()
  authorId = await fx.createAuthor()
  comicId = await fx.createComic({ ownerId: authorId, title: 'Нічне місто' })
  episodeId = await fx.createEpisode({ comicId, number: 4, title: 'Дощ', price: 10 })
  buyerId = await fx.createBuyer(100)
  ;({ app } = createTestApp(pool))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const buy = (userId = buyerId, body: object = { expectedPrice: 10 }) =>
  request(app)
    .post(`/api/comics/${comicId}/episodes/4/purchase`)
    .set('Authorization', fx.bearer(userId))
    .send(body)

const rawRows = async (userId: number) =>
  (
    await pool.query<{ type: string; message: string; isRead: boolean; emailed: boolean }>(
      `SELECT type, message, is_read AS "isRead", emailed_at IS NOT NULL AS emailed
         FROM notification WHERE user_id = $1 ORDER BY id`,
      [userId],
    )
  ).rows

/** Runs the e-mail job once and returns what it sent. */
async function runMailJob(): Promise<OutgoingMail[]> {
  const sent: OutgoingMail[] = []
  const mail: MailClient = {
    send: vi.fn(async (message: OutgoingMail) => {
      sent.push(message)
    }),
  }
  const logger = createLoggerWithSink(() => undefined)
  await createEmailDelivery({ users, mail, logger }).deliverPending()
  return sent
}

describe('the notice of a purchase', () => {
  it('is one unread in-app row of the existing payment type, with the episode, the project and the price', async () => {
    expect((await buy()).body).toEqual({ purchased: true, alreadyPurchased: false, balance: 90 })

    expect(await rawRows(buyerId)).toEqual([
      {
        type: 'payment',
        message: 'Придбано епізод 4 «Дощ» коміксу «Нічне місто»: −10 монет',
        isRead: false,
        emailed: true,
      },
    ])
  })

  it('counts as unread for the bell at once', async () => {
    const api = auth(app, fx.bearer(buyerId))
    expect((await api.get('/api/notifications/unread-count')).body.unreadCount).toBe(0)

    await buy()

    expect((await api.get('/api/notifications/unread-count')).body.unreadCount).toBe(1)
    const list = (await api.get('/api/notifications')).body
    expect(list.items[0]).toMatchObject({ type: 'payment', isRead: false })
  })

  it('is not an e-mail: the job leaves it alone', async () => {
    await buy()

    expect(await runMailJob()).toEqual([])
    expect((await rawRows(buyerId))[0]).toMatchObject({ emailed: true, isRead: false })
  })

  it('does not touch the e-mail of other notifications: the job still sends what is due', async () => {
    await buy()
    await pool.query("INSERT INTO notification (user_id, type, message) VALUES ($1, 'payment', 'Баланс поповнено')", [buyerId])

    const sent = await runMailJob()

    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('Баланс поповнено')
    expect(sent[0]!.text).not.toContain('Придбано')
  })

  it('is written for the buyer only: the author is not notified', async () => {
    await buy()

    expect(await fx.notificationsOf(authorId)).toEqual([])
  })

  it('is not written again for a repeated request (already purchased)', async () => {
    await buy()

    const again = await buy()

    expect(again.body).toMatchObject({ purchased: true, alreadyPurchased: true })
    expect(await rawRows(buyerId)).toHaveLength(1)
    expect(await fx.balanceOf(buyerId)).toBe(90)
  })

  it('is written once when the same request arrives in parallel', async () => {
    const results = await Promise.all([buy(), buy(), buy()])

    expect(results.filter((res) => res.body.alreadyPurchased === false)).toHaveLength(1)
    expect(await rawRows(buyerId)).toHaveLength(1)
  })

  it('is not written when the balance is too small', async () => {
    await fx.setBalance(buyerId, 5)

    const res = await buy()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await rawRows(buyerId)).toEqual([])
    expect(await fx.balanceOf(buyerId)).toBe(5)
  })

  it('is not written when the price on the screen is stale', async () => {
    const res = await buy(buyerId, { expectedPrice: 7 })

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await rawRows(buyerId)).toEqual([])
  })

  it('is not written when the purchases of the project are blocked', async () => {
    await pool.query('UPDATE comic SET purchases_blocked = true WHERE id = $1', [comicId])

    expect((await buy()).status).toBeGreaterThanOrEqual(400)
    expect(await rawRows(buyerId)).toEqual([])
  })

  it('rolls back with the purchase: nothing stays when the transaction fails after the notice', async () => {
    // The author's credit is the last statement; a failure there must take the notice, the debit and the access with it.
    await pool.query('ALTER TABLE author_profile ADD CONSTRAINT test_no_credit CHECK (earned_coins = 0) NOT VALID')
    try {
      const res = await buy()
      expect(res.status).toBeGreaterThanOrEqual(500)
    } finally {
      await pool.query('ALTER TABLE author_profile DROP CONSTRAINT test_no_credit')
    }

    expect(await rawRows(buyerId)).toEqual([])
    expect(await fx.balanceOf(buyerId)).toBe(100)
    expect((await fx.accessOf(buyerId, episodeId))?.purchased ?? false).toBe(false)
  })
})

describe('the text of the notice', () => {
  const notice = { comicTitle: 'Нуар', episodeNumber: 1, episodeTitle: 'Початок' }

  it('names the episode number as stored, the titles and the price', () => {
    expect(purchaseMessage({ ...notice, episodeNumber: 3, price: 10 })).toBe('Придбано епізод 3 «Початок» коміксу «Нуар»: −10 монет')
  })

  it('declines the word «монета» by the price', () => {
    const word = (price: number) => purchaseMessage({ ...notice, price }).split(' ').at(-1)
    expect([1, 2, 5, 11, 21, 22, 100].map(word)).toEqual(['монета', 'монети', 'монет', 'монет', 'монета', 'монети', 'монет'])
  })
})
