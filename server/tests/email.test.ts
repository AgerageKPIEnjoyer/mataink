// E-mail copies of notifications: the delivery against the real test database, and the SMTP client.
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { Express } from 'express'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config/env.js'
import { loadMailConfig } from '../src/config/mail.js'
import { createMailClient, createSmtpMailClient, MailDeliveryError, smtpOptions } from '../src/integrations/mail/mailClient.js'
import type { MailClient, MailTransport, OutgoingMail } from '../src/integrations/mail/mailClient.js'
import { createLoggerWithSink } from '../src/logger.js'
import { createUserRepository } from '../src/repositories/userRepository.js'
import { composeEmail, createEmailDelivery, emailDate, MAX_REFUSALS } from '../src/services/emailDelivery.js'
import { auth } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'
import { eventBody, sendWebhook } from './webhookClient.js'

const pool = createTestPool()
const fx = createFixtures(pool)
const users = createUserRepository(pool)
let app: Express
let logLines: string[]

beforeEach(async () => {
  await fx.reset()
  logLines = []
  ;({ app } = createTestApp(pool, { storage: createFakeStorage() }))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const logger = createLoggerWithSink((_level, line) => logLines.push(line))
const events = () => logLines.map((line) => (JSON.parse(line) as { event: string }).event)

/** A mail client that keeps what it is given; `fail` decides which messages do not get through. */
function fakeMail(fail: (mail: OutgoingMail) => MailDeliveryError | null = () => null) {
  const sent: OutgoingMail[] = []
  const send = vi.fn(async (mail: OutgoingMail) => {
    const error = fail(mail)
    if (error) throw error
    sent.push(mail)
  })
  return { sent, send }
}

const delivery = (mail: MailClient) => createEmailDelivery({ users, mail, logger })
const unreachable = () => new MailDeliveryError('unreachable', 'ECONNECTION')
const refused = () => new MailDeliveryError('refused', 'EENVELOPE', 550)

const addressOf = async (userId: number) =>
  (await pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId])).rows[0]!.email
const rows = async () =>
  (
    await pool.query<{ id: number; sent: boolean; createdAt: Date }>(
      'SELECT id, emailed_at IS NOT NULL AS sent, created_at AS "createdAt" FROM notification ORDER BY id',
    )
  ).rows
const sentFlags = async () => (await rows()).map((row) => row.sent)

async function insert(userId: number, message: string, type = 'payment', minutesAgo = 1): Promise<number> {
  const result = await pool.query<{ id: number }>(
    `INSERT INTO notification (user_id, type, message, created_at)
     VALUES ($1, $2, $3, now() - make_interval(mins => $4)) RETURNING id`,
    [userId, type, message, minutesAgo],
  )
  return result.rows[0]!.id
}

describe('the e-mail text', () => {
  it('gives the date in Kyiv time, in winter and in summer', () => {
    expect(emailDate(new Date('2026-12-08T20:05:00Z'))).toBe('8 грудня 2026, 22:05')
    expect(emailDate(new Date('2026-07-15T12:00:00Z'))).toBe('15 липня 2026, 15:00')
  })

  it('is the notification, its date and two fixed sentences', () => {
    const mail = composeEmail('payment', 'Баланс поповнено на 100 монет', new Date('2026-12-08T20:05:00Z'))

    expect(mail).toEqual({
      subject: 'MataInk: результат оплати',
      text: [
        'Вітаємо!',
        '',
        'Баланс поповнено на 100 монет',
        '',
        'Дата: 8 грудня 2026, 22:05 (за Києвом)',
        '',
        'Це сповіщення також є у вебзастосунку MataInk, у розділі «Сповіщення».',
        'Лист сформовано автоматично, відповідати на нього не потрібно.',
      ].join('\n'),
    })
  })
})

describe('what is sent', () => {
  it('a payment result goes to its owner once and is marked as sent', async () => {
    const userId = await fx.createUser()
    const payment = await fx.createPendingTopUp(userId, 100)
    await sendWebhook(app, eventBody(payment.providerPaymentId))
    const mail = fakeMail()

    await delivery(mail).deliverPending()

    const [row] = await rows()
    expect(mail.sent).toEqual([
      { to: await addressOf(userId), ...composeEmail('payment', 'Баланс поповнено на 100 монет', row!.createdAt) },
    ])
    expect(row!.sent).toBe(true)
    expect(events()).toEqual(['email_sent'])
  })

  it('a returned episode goes to the author with the comment', async () => {
    const authorId = await fx.createAuthor()
    const moderator = auth(app, fx.bearer(await fx.moderatorId(), 'moderator'))
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft', title: 'Titanblade', genres: [GENRE.noir] })
    const episodeId = await fx.createEpisode({ comicId, number: 1, title: 'Prologue', status: 'on_moderation', pages: 1 })
    const verdict = await moderator
      .post(`/api/moderation/episodes/${episodeId}/verdict`)
      .send({ verdict: 'return', comment: 'Перемалюйте обкладинку' })
    expect(verdict.status).toBe(200)
    const mail = fakeMail()

    await delivery(mail).deliverPending()

    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]!.to).toBe(await addressOf(authorId))
    expect(mail.sent[0]!.subject).toBe('MataInk: рішення модератора')
    expect(mail.sent[0]!.text).toContain(
      'Епізод 1 «Prologue» коміксу «Titanblade» повернено на доопрацювання\nКоментар модератора: Перемалюйте обкладинку',
    )
    expect(mail.sent[0]!.text).toMatch(/\nДата: \d{1,2} \S+ \d{4}, \d{2}:\d{2} \(за Києвом\)\n/)
  })

  it('a new episode goes out under its own subject', async () => {
    const userId = await fx.createUser()
    const message = 'Новий епізод коміксу «Titanblade»: епізод 2 «Розлом»'
    await insert(userId, message, 'new_episode')
    const mail = fakeMail()

    await delivery(mail).deliverPending()

    const [row] = await rows()
    expect(mail.sent).toEqual([{ to: await addressOf(userId), ...composeEmail('new_episode', message, row!.createdAt) }])
    expect(mail.sent[0]!.subject).toBe('MataInk: новий епізод')
    expect(row!.sent).toBe(true)
  })

  it('not what is older than a day', async () => {
    const userId = await fx.createUser()
    await insert(userId, 'old', 'payment', 25 * 60)
    await insert(userId, 'old episode', 'new_episode', 25 * 60)
    await insert(userId, 'recent', 'payment', 23 * 60)
    const mail = fakeMail()

    await delivery(mail).deliverPending()

    expect(mail.sent.map((item) => item.text.split('\n')[2])).toEqual(['recent'])
    expect(await sentFlags()).toEqual([false, false, true])
  })
})

describe('never twice', () => {
  it('sends nothing on a second run or after a restart', async () => {
    await insert(await fx.createUser(), 'one')
    const mail = fakeMail()
    const first = delivery(mail)

    await first.deliverPending()
    await first.deliverPending()
    await delivery(mail).deliverPending()

    expect(mail.send).toHaveBeenCalledTimes(1)
  })

  it('two senders at once share the rows', async () => {
    const userId = await fx.createUser()
    for (let n = 1; n <= 12; n += 1) await insert(userId, `n${n}`, 'payment', n)
    const sent: string[] = []
    const slow: MailClient = {
      async send(mail) {
        await new Promise((resolve) => setTimeout(resolve, 5))
        sent.push(mail.text.split('\n')[2]!)
      },
    }

    await Promise.all([delivery(slow).deliverPending(), delivery(slow).deliverPending()])

    expect(sent).toHaveLength(12)
    expect(new Set(sent).size).toBe(12)
  })

  it('releases its own claim only', async () => {
    const id = await insert(await fx.createUser(), 'one')
    const claim = await users.claimNotificationForEmail([], 24)

    await pool.query("UPDATE notification SET emailed_at = emailed_at + interval '1 microsecond' WHERE id = $1", [id])
    expect(await users.releaseEmailClaim(id, claim!.claimedAt)).toBe(false)
    expect(await sentFlags()).toEqual([true])

    await pool.query('UPDATE notification SET emailed_at = $2::timestamptz WHERE id = $1', [id, claim!.claimedAt])
    expect(await users.releaseEmailClaim(id, claim!.claimedAt)).toBe(true)
    expect(await sentFlags()).toEqual([false])
  })
})

describe('when SMTP fails', () => {
  it('the payment still goes through, the row waits, and a later run sends it', async () => {
    const userId = await fx.createBuyer(40)
    const payment = await fx.createPendingTopUp(userId, 500)
    const down = fakeMail(unreachable)

    expect((await sendWebhook(app, eventBody(payment.providerPaymentId))).status).toBe(200)
    await delivery(down).deliverPending()

    expect(await fx.balanceOf(userId)).toBe(540)
    expect(await sentFlags()).toEqual([false])
    const working = fakeMail()
    await delivery(working).deliverPending()
    expect(working.sent).toHaveLength(1)
    expect(await sentFlags()).toEqual([true])
  })

  it('stops the run at the first row that finds nobody there, however often it is asked', async () => {
    const userId = await fx.createUser()
    await insert(userId, 'a', 'payment', 3)
    await insert(userId, 'b', 'payment', 2)
    const down = fakeMail(unreachable)
    const sender = delivery(down)

    for (let run = 0; run < MAX_REFUSALS + 2; run += 1) await sender.deliverPending()

    // One try per run, and an outage does not count against the row.
    expect(down.send).toHaveBeenCalledTimes(MAX_REFUSALS + 2)
    expect(await sentFlags()).toEqual([false, false])
    expect(new Set(events())).toEqual(new Set(['email_unreachable']))
  })

  it('tries a refused message once per run, five times, without holding back the next', async () => {
    const stubborn = await fx.createUser()
    const other = await fx.createUser()
    await insert(stubborn, 'refused', 'payment', 5)
    await insert(other, 'fine', 'payment', 4)
    const rejected = await addressOf(stubborn)
    const mail = fakeMail((item) => (item.to === rejected ? refused() : null))
    const sender = delivery(mail)
    const triesFor = (address: string) => mail.send.mock.calls.filter(([item]) => item.to === address).length

    await sender.deliverPending()
    expect(triesFor(rejected)).toBe(1)
    expect(mail.sent).toHaveLength(1)

    for (let run = 0; run < MAX_REFUSALS + 3; run += 1) await sender.deliverPending()

    expect(triesFor(rejected)).toBe(MAX_REFUSALS)
    expect(events().filter((event) => event === 'email_abandoned')).toHaveLength(1)
    expect(await sentFlags()).toEqual([false, true])
  })

  it('logs ids and codes only, also when the error names the address', async () => {
    const userId = await fx.createUser()
    await insert(userId, 'secret text of the notification')
    const address = await addressOf(userId)
    const transport: MailTransport = {
      sendMail: async () => {
        throw Object.assign(new Error(`550 <${address}> rejected`), {
          code: 'EENVELOPE',
          responseCode: 550,
          response: `550 <${address}> unknown`,
          rejected: [address],
        })
      },
    }

    await delivery(createMailClient(transport, 'from@mataink.local')).deliverPending()

    expect(JSON.parse(logLines[0]!)).toMatchObject({
      event: 'email_rejected',
      userId,
      errorCode: 'EENVELOPE',
      responseCode: 550,
      attempt: 1,
    })
    const log = logLines.join('\n')
    expect(log).not.toContain(address)
    expect(log).not.toContain('@')
    expect(log).not.toContain('secret text')
  })
})

describe('the SMTP client', () => {
  const message: OutgoingMail = { to: 'someone@example.com', subject: 's', text: 't' }

  it('hands nodemailer plain text only: no html, no attachments, no attachDataUrls', async () => {
    const sendMail = vi.fn<MailTransport['sendMail']>().mockResolvedValue(undefined)
    const extra = { ...message, html: '<b>x</b>', attachments: [{}], attachDataUrls: true }

    await createMailClient({ sendMail }, 'from@mataink.local').send(extra)

    expect(sendMail.mock.calls[0]![0]).toEqual({ from: 'from@mataink.local', ...message })
    const options = smtpOptions('mail', 1025)
    for (const name of ['html', 'attachments', 'attachDataUrls']) {
      expect(options).not.toHaveProperty(name)
    }
    expect(options).toMatchObject({ disableFileAccess: true, disableUrlAccess: true })
  })

  it('reports a closed port as unreachable', async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const { port } = closed.address() as AddressInfo
    await new Promise((resolve) => closed.close(resolve))

    const attempt = createSmtpMailClient({ host: '127.0.0.1', port, from: 'from@mataink.local' }).send(message)

    await expect(attempt).rejects.toMatchObject({ name: 'MailDeliveryError', kind: 'unreachable' })
  })

  it('reports a recipient the server will not take as refused, without the address', async () => {
    // Just enough SMTP to turn the recipient down.
    const server = createServer((socket) => {
      socket.write('220 test\r\n')
      socket.on('data', (data) => {
        const command = data.toString().slice(0, 4).toUpperCase()
        if (command === 'RCPT') socket.write('550 no such user someone@example.com\r\n')
        else if (command === 'QUIT') socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo

    const error: unknown = await createSmtpMailClient({ host: '127.0.0.1', port, from: 'from@mataink.local' })
      .send(message)
      .catch((reason: unknown) => reason)
    server.close()

    expect(error).toMatchObject({ kind: 'refused', responseCode: 550 })
    expect(String((error as Error).stack)).not.toContain('example.com')
  })
})

describe('the settings', () => {
  it('turn e-mail off without SMTP_HOST, whatever the rest says', () => {
    expect(loadMailConfig({})).toBeNull()
    expect(loadMailConfig({ SMTP_HOST: '  ', SMTP_PORT: 'nonsense' })).toBeNull()
    const config = loadConfig({
      DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
      JWT_SECRET: 'x'.repeat(40),
      PAYMENT_WEBHOOK_SECRET: 'w'.repeat(40),
    })
    expect(config.mail).toBeNull()
  })

  it('have defaults for everything but the host', () => {
    expect(loadMailConfig({ SMTP_HOST: 'mail', SMTP_FROM: '' })).toEqual({
      host: 'mail',
      port: 1025,
      from: 'MataInk <no-reply@mataink.local>',
      jobIntervalSeconds: 60,
    })
  })

  it.each([
    ['SMTP_PORT', '0'],
    ['SMTP_PORT', '70000'],
    ['SMTP_PORT', 'abc'],
    ['MAIL_JOB_INTERVAL_SECONDS', '0'],
    ['MAIL_JOB_INTERVAL_SECONDS', '3601'],
    ['MAIL_JOB_INTERVAL_SECONDS', '1.5'],
  ])('refuse to start with %s=%s', (name, value) => {
    expect(() => loadMailConfig({ SMTP_HOST: 'mail', [name]: value })).toThrow(name)
  })
})
