// Notifications about new episodes for the readers who keep the comic in their library (ТЗ 4.1.5).
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createTransactionRunner } from '../src/db/transaction.js'
import { createPublicationJob } from '../src/jobs/publicationJob.js'
import { createLoggerWithSink } from '../src/logger.js'
import { createComicRepository } from '../src/repositories/comicRepository.js'
import { createUserRepository } from '../src/repositories/userRepository.js'
import { createEmailDelivery } from '../src/services/emailDelivery.js'
import { createModerationService } from '../src/services/moderationService.js'
import { createNotificationService } from '../src/services/notificationService.js'
import type { NotificationService } from '../src/services/notificationService.js'
import { createStorageService } from '../src/services/storageService.js'
import type { OutgoingMail } from '../src/integrations/mail/mailClient.js'
import { auth, futureIso } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
const users = createUserRepository(pool)
const logger = createLoggerWithSink(() => undefined)

/** The moderation service as the server wires it, for the publication job. */
const moderationService = (notifications: NotificationService = createNotificationService({ users })) =>
  createModerationService({
    comics: createComicRepository(pool),
    storage: createStorageService(createFakeStorage(), undefined, logger),
    notifications,
    runInTransaction: createTransactionRunner(pool),
    logger,
  })

const runPublicationJob = (notifications?: NotificationService) =>
  createPublicationJob(() => moderationService(notifications).publishDueEpisodes(), logger).run()

let app: Express
let authorId: number
let readerId: number
let moderator: AuthedApi
let comicId: number

beforeEach(async () => {
  await fx.reset()
  ;({ app } = createTestApp(pool, { storage: createFakeStorage() }))
  authorId = await fx.createAuthor()
  readerId = await fx.createUser()
  moderator = auth(app, fx.bearer(await fx.moderatorId(), 'moderator'))
  comicId = await fx.createComic({ ownerId: authorId, title: 'Titanblade' })
  await fx.createEpisode({ comicId, number: 1 })
  await save(readerId)
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

async function save(userId: number, id = comicId) {
  const res = await request(app).put(`/api/library/${id}`).set('Authorization', fx.bearer(userId))
  expect(res.status).toBe(200)
}

const submitted = (number = 2, extra: { publishAt?: string; title?: string } = {}) =>
  fx.createEpisode({ comicId, number, title: 'Fracture', status: 'on_moderation', pages: 1, ...extra })

const decide = (episodeId: number, body: object = { verdict: 'approve' }) =>
  moderator.post(`/api/moderation/episodes/${episodeId}/verdict`).send(body)

const noticesOf = async (userId: number) =>
  (
    await pool.query<{ message: string }>(
      "SELECT message FROM notification WHERE user_id = $1 AND type = 'new_episode' ORDER BY id",
      [userId],
    )
  ).rows.map((row) => row.message)

const statusOf = async (episodeId: number) =>
  (await pool.query<{ status: string }>('SELECT status FROM episode WHERE id = $1', [episodeId])).rows[0]!.status

const MESSAGE = 'Новий епізод коміксу «Titanblade»: епізод 2 «Fracture»'

/** An approved episode whose date has come, but which the job has not seen yet. */
async function due(number = 2) {
  const episodeId = await fx.createEpisode({
    comicId,
    number,
    title: 'Fracture',
    status: 'approved',
    publishAt: '2020-01-01T00:00:00Z',
    pages: 1,
  })
  return episodeId
}

describe('an approval that publishes at once', () => {
  it('tells the readers who keep the comic, once, and shows it in their list', async () => {
    const other = await fx.createUser()
    await save(other)

    expect((await decide(await submitted())).status).toBe(200)

    expect(await noticesOf(readerId)).toEqual([MESSAGE])
    expect(await noticesOf(other)).toEqual([MESSAGE])
    const list = await request(app).get('/api/notifications').set('Authorization', fx.bearer(readerId))
    expect(list.body.items).toMatchObject([{ type: 'new_episode', message: MESSAGE, isRead: false }])
  })

  it('tells nobody who does not keep it, removed it, or wrote it', async () => {
    const never = await fx.createUser()
    const removed = await fx.createUser()
    const rated = await fx.createUser()
    await save(removed)
    await request(app).delete(`/api/library/${comicId}`).set('Authorization', fx.bearer(removed))
    await fx.rate(rated, comicId, 5)
    await save(authorId)

    await decide(await submitted())

    for (const userId of [never, removed, rated, authorId]) {
      expect(await noticesOf(userId)).toEqual([])
    }
    expect(await noticesOf(readerId)).toEqual([MESSAGE])
  })

  it.each(['return', 'reject'])('says nothing after a verdict "%s"', async (verdict) => {
    await decide(await submitted(), { verdict, comment: 'Виправте' })

    expect(await noticesOf(readerId)).toEqual([])
  })

  it('does not repeat itself when the verdict is sent twice', async () => {
    const episodeId = await submitted()

    await decide(episodeId)
    expect((await decide(episodeId)).status).toBe(409)
    await runPublicationJob()

    expect(await noticesOf(readerId)).toEqual([MESSAGE])
  })
})

describe('scheduled publication', () => {
  it('tells the readers when the date comes, not at the approval, and once', async () => {
    const episodeId = await submitted(2, { publishAt: futureIso() })
    await decide(episodeId)
    expect(await noticesOf(readerId)).toEqual([])
    await runPublicationJob()
    expect(await noticesOf(readerId)).toEqual([])

    await pool.query("UPDATE episode SET publish_at = now() - interval '1 second' WHERE id = $1", [episodeId])
    await runPublicationJob()
    await runPublicationJob()

    expect(await statusOf(episodeId)).toBe('published')
    expect(await noticesOf(readerId)).toEqual([MESSAGE])
  })

  it('tells about every episode that is due, and nothing about a hidden one', async () => {
    // Stored out of order: the notifications must still follow the episode numbers.
    await due(3)
    await due(2)
    const hidden = await due(4)
    await pool.query('UPDATE episode SET is_hidden = true WHERE id = $1', [hidden])

    await runPublicationJob()

    expect(await noticesOf(readerId)).toEqual([MESSAGE, MESSAGE.replace('епізод 2', 'епізод 3')])
  })

  it('says nothing about a comic that was hidden', async () => {
    const episodeId = await due()
    await pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])

    await runPublicationJob()

    expect(await statusOf(episodeId)).toBe('published')
    expect(await noticesOf(readerId)).toEqual([])
  })

  it('publishes and notifies together: after a failure the next run does both', async () => {
    const episodeId = await due()
    const real = createNotificationService({ users })
    const failing: NotificationService = {
      ...real,
      async newEpisode(notice, tx) {
        await real.newEpisode(notice, tx)
        throw new Error('the database went away')
      },
    }

    await expect(moderationService(failing).publishDueEpisodes()).rejects.toThrow('went away')
    expect(await statusOf(episodeId)).toBe('approved')
    expect(await noticesOf(readerId)).toEqual([])

    await runPublicationJob()
    expect(await statusOf(episodeId)).toBe('published')
    expect(await noticesOf(readerId)).toEqual([MESSAGE])
  })
})

describe('with the longest titles', () => {
  it('keeps the whole text in the row, in the API and in the e-mail', async () => {
    const comicTitle = 'К'.repeat(100)
    const episodeTitle = 'Е'.repeat(100)
    await pool.query('UPDATE comic SET title = $2 WHERE id = $1', [comicId, comicTitle])
    await decide(await submitted(2, { title: episodeTitle }))
    const expected = `Новий епізод коміксу «${comicTitle}»: епізод 2 «${episodeTitle}»`

    expect(await noticesOf(readerId)).toEqual([expected])
    const list = await request(app).get('/api/notifications').set('Authorization', fx.bearer(readerId))
    expect(list.body.items[0].message).toBe(expected)

    const sent: OutgoingMail[] = []
    await createEmailDelivery({ users, mail: { send: async (mail) => void sent.push(mail) }, logger }).deliverPending()
    const mail = sent.find((item) => item.subject === 'MataInk: новий епізод')
    expect(mail?.text).toContain(`\n${expected}\n`)
  })
})
