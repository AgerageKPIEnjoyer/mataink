// /api/moderation: the queue, inspection and verdicts, and what an approval does to the public catalog.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createPublicationJob } from '../src/jobs/publicationJob.js'
import { createLoggerWithSink } from '../src/logger.js'
import { createComicRepository } from '../src/repositories/comicRepository.js'
import { auth, futureIso, postComic } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import type { FakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import type { NewEpisode } from './fixtures.js'
import { png } from './images.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
const comics = createComicRepository(pool)
let app: Express
let storage: FakeStorage
let logLines: string[]
let authorId: number
let author: AuthedApi
let moderatorId: number
let moderator: AuthedApi

beforeEach(async () => {
  await fx.reset()
  storage = createFakeStorage()
  ;({ app, logLines } = createTestApp(pool, { storage }))
  authorId = await fx.createAuthor()
  author = auth(app, fx.bearer(authorId))
  moderatorId = await fx.moderatorId()
  moderator = auth(app, fx.bearer(moderatorId, 'moderator'))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper: rows are inspected, not typed
const rowsOf = async (sql: string, params: unknown[] = []): Promise<Record<string, any>[]> =>
  (await pool.query(sql, params)).rows

const episodeRow = async (id: number) =>
  (await rowsOf('SELECT status, publish_at AS "publishAt" FROM episode WHERE id = $1', [id]))[0]!
const comicStatus = async (id: number) => (await rowsOf('SELECT status FROM comic WHERE id = $1', [id]))[0]!.status
const auditOf = (episodeId: number) =>
  rowsOf(
    `SELECT moderator_id AS "moderatorId", comic_id AS "comicId", action, comment
       FROM moderation_audit WHERE episode_id = $1 ORDER BY id`,
    [episodeId],
  )

/** A draft project with everything a submission needs, and one episode that is already on moderation. */
async function submitted(episode: Partial<NewEpisode> = {}, title?: string) {
  const comicId = await fx.createComic({
    ownerId: authorId,
    title,
    status: 'draft',
    synopsis: 'Annotation of the project',
    genres: [GENRE.noir, GENRE.mystery],
    credits: [{ name: 'A. Writer', role: 'Сценарист' }, { name: 'B. Painter' }],
  })
  const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'on_moderation', pages: 2, ...episode })
  return { comicId, episodeId }
}

const verdictPath = (episodeId: number) => `/api/moderation/episodes/${episodeId}/verdict`
const decide = (episodeId: number, body: object) => moderator.post(verdictPath(episodeId)).send(body)
const queueIds = async (page = 1) =>
  (await moderator.get(`/api/moderation/queue?page=${page}`)).body.items.map(
    (item: { episodeId: number }) => item.episodeId,
  )

describe('who may moderate', () => {
  it('refuses guests, readers and authors on every route and changes nothing', async () => {
    const { episodeId } = await submitted()
    const readerId = await fx.createUser()
    const routes = [
      ['get', '/api/moderation/queue'],
      ['get', `/api/moderation/episodes/${episodeId}`],
      ['post', verdictPath(episodeId)],
    ] as const

    for (const [method, path] of routes) {
      expect((await request(app)[method](path).send({ verdict: 'approve' })).status).toBe(401)
      for (const userId of [readerId, authorId]) {
        const res = await auth(app, fx.bearer(userId))[method](path).send({ verdict: 'approve' })
        expect(res.status).toBe(403)
      }
    }
    expect((await episodeRow(episodeId)).status).toBe('on_moderation')
    expect(await auditOf(episodeId)).toEqual([])
  })

  it('keeps the moderator out of the author cabinet', async () => {
    const { comicId, episodeId } = await submitted()
    expect((await moderator.get('/api/author/comics')).status).toBe(403)
    expect((await moderator.get(`/api/author/comics/${comicId}`)).status).toBe(403)
    expect((await moderator.get(`/api/author/episodes/${episodeId}`)).status).toBe(403)
    expect((await moderator.post(`/api/author/episodes/${episodeId}/submit`)).status).toBe(403)
  })

  it('sends no-store with every answer', async () => {
    const res = await moderator.get('/api/moderation/queue')
    expect(res.headers['cache-control']).toBe('no-store')
  })
})

describe('GET /api/moderation/queue', () => {
  it('lists what waits, oldest first by creation time and then by id, ten per page', async () => {
    const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T10:00:00Z`
    // Inserted newest first, so the order cannot come from the ids by accident.
    const byDay = new Map<number, number>()
    for (let n = 12; n >= 1; n -= 1) {
      byDay.set(n, (await submitted({ createdAt: day(n) })).episodeId)
    }
    const sameTimeAsFirst = (await submitted({ createdAt: day(1) })).episodeId

    const expected = [byDay.get(1)!, sameTimeAsFirst, ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => byDay.get(n)!)]
    const first = await moderator.get('/api/moderation/queue')
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ page: 1, pageSize: 10, total: 13, totalPages: 2 })
    expect(await queueIds(1)).toEqual(expected.slice(0, 10))
    expect(await queueIds(2)).toEqual(expected.slice(10))

    const past = await moderator.get('/api/moderation/queue?page=3')
    expect(past.body).toMatchObject({ items: [], total: 13, totalPages: 2 })
    expect((await moderator.get('/api/moderation/queue?page=0')).status).toBe(400)
    expect((await moderator.get('/api/moderation/queue?page=x')).status).toBe(400)
  })

  it('shows the cover, title, genres, authors and date of each item, and no storage keys', async () => {
    const { episodeId } = await submitted({ title: 'Prologue', createdAt: '2026-04-22T10:00:00Z' }, 'Midnight')
    const res = await moderator.get('/api/moderation/queue')
    expect(res.body.items).toEqual([
      {
        episodeId,
        comicTitle: 'Midnight',
        episodeNumber: 1,
        episodeTitle: 'Prologue',
        coverUrl: expect.stringContaining('X-Amz-Signature='),
        genres: [
          { id: GENRE.noir, name: 'Нуар' },
          { id: GENRE.mystery, name: 'Містика' },
        ],
        authors: ['A. Writer', 'B. Painter'],
        submittedAt: '2026-04-22T10:00:00.000Z',
      },
    ])
  })

  it('leaves out other statuses and deleted (hidden) episodes and projects', async () => {
    const waiting = await submitted()
    for (const status of ['draft', 'approved', 'published', 'returned', 'rejected'] as const) {
      await submitted({ status })
    }
    await submitted({ isHidden: true })
    const hiddenComic = await submitted()
    await pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [hiddenComic.comicId])

    expect(await queueIds()).toEqual([waiting.episodeId])
    expect((await moderator.get('/api/moderation/queue')).body.total).toBe(1)
    expect((await moderator.get(`/api/moderation/episodes/${hiddenComic.episodeId}`)).status).toBe(404)
    expect((await decide(hiddenComic.episodeId, { verdict: 'approve' })).status).toBe(404)
  })
})

describe('GET /api/moderation/episodes/:id', () => {
  it('gives the whole submission with page links that live at most 15 minutes', async () => {
    const publishAt = futureIso()
    const { comicId, episodeId } = await submitted({ price: 15, publishAt, title: 'Gate' }, 'Titanblade')
    await submitted()

    const res = await moderator.get(`/api/moderation/episodes/${episodeId}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      episodeId,
      number: 1,
      title: 'Gate',
      access: 'paid',
      price: 15,
      publishAt,
      history: [],
      queueSize: 2,
      comic: {
        id: comicId,
        title: 'Titanblade',
        synopsis: 'Annotation of the project',
        status: 'draft',
        credits: [
          { name: 'A. Writer', role: 'Сценарист' },
          { name: 'B. Painter', role: 'Художник' },
        ],
      },
    })
    expect(res.body.comic.authorNickname).toMatch(/^fixture/)
    expect(res.body.pages.map((page: { pageNumber: number }) => page.pageNumber)).toEqual([1, 2])

    const links: string[] = [
      ...res.body.pages.map((page: { url: string }) => page.url),
      res.body.previewUrl,
      res.body.comic.coverUrl,
    ]
    for (const link of links) {
      expect(Number(new URL(link).searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(900)
    }
    expect(res.text).not.toMatch(/"(storageKey|previewKey|coverKey)"/)
  })

  it('answers 404 for anything that is not waiting for a verdict', async () => {
    for (const status of ['draft', 'approved', 'published', 'returned', 'rejected'] as const) {
      const { episodeId } = await submitted({ status })
      expect((await moderator.get(`/api/moderation/episodes/${episodeId}`)).status).toBe(404)
    }
    expect((await moderator.get('/api/moderation/episodes/999999')).status).toBe(404)
    expect((await moderator.get('/api/moderation/episodes/abc')).status).toBe(404)
  })
})

describe('POST /api/moderation/episodes/:id/verdict', () => {
  it('requires a known verdict, and a comment to return or reject', async () => {
    const { episodeId } = await submitted()
    const bad: object[] = [
      {},
      { verdict: 'publish' },
      { verdict: 'return' },
      { verdict: 'return', comment: '   \n ' },
      { verdict: 'reject' },
      { verdict: 'reject', comment: '' },
      { verdict: 'reject', comment: 42 },
      { verdict: 'return', comment: 'x'.repeat(2001) },
      { verdict: 'return', comment: 'nul\u0000byte' },
    ]
    for (const body of bad) {
      const res = await decide(episodeId, body)
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect((await episodeRow(episodeId)).status).toBe('on_moderation')
    expect(await auditOf(episodeId)).toEqual([])
    expect(await fx.notificationsOf(authorId)).toEqual([])

    // The limit counts characters, and line breaks are fine.
    const longest = `Рядок\n${'ї'.repeat(1994)}`
    expect((await decide(episodeId, { verdict: 'return', comment: longest })).status).toBe(200)
  })

  it('approves the first episode: published now, the project too, with an audit row and a notification', async () => {
    const { comicId, episodeId } = await submitted({ title: 'Gate' }, 'Titanblade')
    const before = Date.now()

    const res = await decide(episodeId, { verdict: 'approve' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'published' })

    const episode = await episodeRow(episodeId)
    expect(episode.status).toBe('published')
    expect(episode.publishAt.getTime()).toBeGreaterThanOrEqual(before - 5000)
    expect(episode.publishAt.getTime()).toBeLessThanOrEqual(Date.now() + 5000)
    expect(await comicStatus(comicId)).toBe('published')
    expect(await auditOf(episodeId)).toEqual([{ moderatorId, comicId, action: 'approved', comment: null }])
    expect(await fx.notificationsOf(authorId)).toEqual([
      { type: 'moderation', message: 'Епізод 1 «Gate» коміксу «Titanblade» схвалено й опубліковано', isRead: false },
    ])
    expect((await rowsOf('SELECT emailed_at FROM notification'))[0]!.emailed_at).toBeNull()
    expect(await queueIds()).toEqual([])
    expect(logLines.some((line) => line.includes('"moderation_verdict"'))).toBe(true)
  })

  it('moves a date that has passed meanwhile to the moment of approval', async () => {
    const { episodeId } = await submitted({ publishAt: '2020-01-01T00:00:00Z' })
    expect((await decide(episodeId, { verdict: 'approve' })).body.status).toBe('published')
    expect((await episodeRow(episodeId)).publishAt.getFullYear()).toBeGreaterThan(2020)
  })

  it('keeps an episode with a future date as approved, while its project appears in the catalog', async () => {
    const publishAt = futureIso()
    const { comicId, episodeId } = await submitted({ publishAt })

    const res = await decide(episodeId, { verdict: 'approve', comment: 'Добре' })
    expect(res.body).toEqual({ status: 'approved' })
    expect((await episodeRow(episodeId)).publishAt.toISOString()).toBe(publishAt)
    expect(await comicStatus(comicId)).toBe('published')
    expect((await fx.notificationsOf(authorId))[0]!.message).toMatch(/призначену дату.*\nКоментар модератора: Добре$/s)

    expect((await request(app).get('/api/comics')).body.items.map((item: { id: number }) => item.id)).toEqual([comicId])
    expect((await request(app).get(`/api/comics/${comicId}`)).body.episodesCount).toBe(0)
    expect((await request(app).get(`/api/comics/${comicId}/episodes/1`)).status).toBe(404)
  })

  it('leaves a published project as it is when a later episode is approved', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'published' })
    await fx.createEpisode({ comicId, number: 1 })
    const second = await fx.createEpisode({ comicId, number: 2, status: 'on_moderation' })

    expect((await decide(second, { verdict: 'approve' })).body.status).toBe('published')
    expect(await comicStatus(comicId)).toBe('published')
    expect((await request(app).get(`/api/comics/${comicId}`)).body.episodesCount).toBe(2)
  })

  it('returns an episode, which the author fixes and sends again, and then approves it', async () => {
    const { comicId, episodeId } = await submitted({ title: 'Gate' })
    const comment = 'Виправте назву'
    expect((await decide(episodeId, { verdict: 'return', comment })).body).toEqual({ status: 'returned' })
    expect(await comicStatus(comicId)).toBe('draft')

    const seen = await author.get(`/api/author/episodes/${episodeId}`)
    expect(seen.body).toMatchObject({ status: 'returned', editMode: 'full', lastVerdict: { action: 'returned', comment } })
    expect((await author.patch(`/api/author/episodes/${episodeId}`).send({ title: 'The Gate' })).status).toBe(204)
    expect((await author.post(`/api/author/episodes/${episodeId}/submit`)).status).toBe(200)

    const again = await moderator.get(`/api/moderation/episodes/${episodeId}`)
    expect(again.body.history).toEqual([
      { action: 'returned', comment, createdAt: expect.any(String), moderatorNickname: expect.any(String) },
    ])
    expect((await decide(episodeId, { verdict: 'approve' })).body.status).toBe('published')

    expect((await auditOf(episodeId)).map((row) => row.action)).toEqual(['returned', 'approved'])
    const messages = (await fx.notificationsOf(authorId)).map((row) => row.message)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain(`повернено на доопрацювання\nКоментар модератора: ${comment}`)
  })

  it('rejects for good: no resubmission, and the project stays a draft', async () => {
    const { comicId, episodeId } = await submitted()
    expect((await decide(episodeId, { verdict: 'reject', comment: 'Плагіат' })).body).toEqual({ status: 'rejected' })

    const resubmit = await author.post(`/api/author/episodes/${episodeId}/submit`)
    expect(resubmit.status).toBe(409)
    expect(resubmit.body.error.code).toBe('EPISODE_REJECTED')
    expect(await comicStatus(comicId)).toBe('draft')
    expect((await request(app).get(`/api/comics/${comicId}`)).status).toBe(404)
    expect((await fx.notificationsOf(authorId))[0]!.message).toContain('відхилено\nКоментар модератора: Плагіат')
  })

  it('answers 409 for an episode that is not on moderation and 404 for a missing one', async () => {
    for (const status of ['draft', 'approved', 'published', 'returned', 'rejected'] as const) {
      const { episodeId } = await submitted({ status })
      const res = await decide(episodeId, { verdict: 'approve' })
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('NOT_ON_MODERATION')
      expect((await episodeRow(episodeId)).status).toBe(status)
    }
    expect((await decide(999999, { verdict: 'approve' })).status).toBe(404)
    expect(await rowsOf('SELECT 1 FROM moderation_audit')).toEqual([])
  })

  it('lets exactly one of several simultaneous verdicts through', async () => {
    const { episodeId } = await submitted()
    const results = await Promise.all([
      decide(episodeId, { verdict: 'approve' }),
      decide(episodeId, { verdict: 'reject', comment: 'Ні' }),
      decide(episodeId, { verdict: 'return', comment: 'Ще раз' }),
      decide(episodeId, { verdict: 'approve' }),
    ])
    expect(results.map((res) => res.status).sort()).toEqual([200, 409, 409, 409])
    expect(await auditOf(episodeId)).toHaveLength(1)
    expect(await fx.notificationsOf(authorId)).toHaveLength(1)
    const winner = results.find((res) => res.status === 200)!
    expect((await episodeRow(episodeId)).status).toBe(winner.body.status)
  })

  it('changes nothing at all when one step of the verdict fails', async () => {
    const { comicId, episodeId } = await submitted()
    await pool.query(`CREATE FUNCTION test_fail_insert() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`)
    await pool.query(
      'CREATE TRIGGER test_fail BEFORE INSERT ON notification FOR EACH ROW EXECUTE FUNCTION test_fail_insert()',
    )
    try {
      expect((await decide(episodeId, { verdict: 'approve' })).status).toBe(500)
    } finally {
      await pool.query('DROP TRIGGER test_fail ON notification')
      await pool.query('DROP FUNCTION test_fail_insert')
    }
    expect((await episodeRow(episodeId)).status).toBe('on_moderation')
    expect(await comicStatus(comicId)).toBe('draft')
    expect(await auditOf(episodeId)).toEqual([])
  })

  it('writes an audit trail that cannot be changed or removed', async () => {
    const { episodeId } = await submitted()
    await decide(episodeId, { verdict: 'approve' })
    await expect(pool.query("UPDATE moderation_audit SET action = 'rejected'")).rejects.toThrow('append-only')
    await expect(pool.query('DELETE FROM moderation_audit')).rejects.toThrow('append-only')
    await expect(pool.query('TRUNCATE moderation_audit')).rejects.toThrow('append-only')
  })

  it('cannot be raced by a delete: the author cannot delete an episode that is on moderation', async () => {
    const fresh = await submitted()
    const refused = await author.delete(`/api/author/episodes/${fresh.episodeId}`)
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('EPISODE_LOCKED')
    expect(await queueIds()).toEqual([fresh.episodeId])
    expect((await decide(fresh.episodeId, { verdict: 'approve' })).status).toBe(200)
  })

  it('cannot be given on an episode that was hidden after an earlier verdict', async () => {
    const ruled = await submitted()
    await decide(ruled.episodeId, { verdict: 'return', comment: 'Ще раз' })
    expect((await author.delete(`/api/author/episodes/${ruled.episodeId}`)).body).toEqual({ result: 'hidden' })
    expect(await queueIds()).toEqual([])
    expect((await decide(ruled.episodeId, { verdict: 'approve' })).status).toBe(404)
  })

  it('locks the episode against other verdicts but not against a purchase of it', async () => {
    const { episodeId } = await submitted()
    const buyerId = await fx.createUser()
    const holder = await pool.connect()
    const other = await pool.connect()
    try {
      await holder.query('BEGIN')
      await comics.lockForVerdict(episodeId, holder)

      await other.query('BEGIN')
      await other.query("SET LOCAL lock_timeout = '500ms'")
      // The foreign-key check of a purchase row: FOR UPDATE on the episode would block it.
      await other.query(
        'INSERT INTO reader_episode (user_id, episode_id, purchased_at, price_paid) VALUES ($1, $2, now(), 10)',
        [buyerId, episodeId],
      )
      await expect(comics.lockForVerdict(episodeId, other)).rejects.toThrow('lock timeout')
    } finally {
      await other.query('ROLLBACK')
      await holder.query('ROLLBACK')
      other.release()
      holder.release()
    }
  })
})

describe('scheduled publication', () => {
  it('marks due episodes as published, once, and leaves everything else alone', async () => {
    const past = '2020-01-01T00:00:00Z'
    const due = await submitted({ status: 'approved', publishAt: past })
    const undated = await submitted({ status: 'approved', publishAt: null })
    const later = await submitted({ status: 'approved', publishAt: futureIso() })
    const waiting = await submitted({ publishAt: past })
    const returned = await submitted({ status: 'returned', publishAt: past })

    const lines: string[] = []
    const logger = createLoggerWithSink((_level, line) => lines.push(line))
    const job = createPublicationJob(async () => (await comics.publishDueEpisodes()).length, logger)
    await job.run()

    const statusOf = async (id: number) => (await episodeRow(id)).status
    expect(await statusOf(due.episodeId)).toBe('published')
    expect(await statusOf(undated.episodeId)).toBe('published')
    expect(await statusOf(later.episodeId)).toBe('approved')
    expect(await statusOf(waiting.episodeId)).toBe('on_moderation')
    expect(await statusOf(returned.episodeId)).toBe('returned')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'episodes_published', count: 2 })

    await job.run()
    expect(await comics.publishDueEpisodes()).toEqual([])
    expect(lines).toHaveLength(1)
  })

  it('lets readers in as soon as the date passes, before the job has run', async () => {
    const { comicId, episodeId } = await submitted({ publishAt: futureIso() })
    await decide(episodeId, { verdict: 'approve' })
    const read = () => request(app).get(`/api/comics/${comicId}/episodes/1`)
    expect((await read()).status).toBe(404)

    await pool.query("UPDATE episode SET publish_at = now() - interval '1 second' WHERE id = $1", [episodeId])
    expect((await read()).status).toBe(200)
    expect((await episodeRow(episodeId)).status).toBe('approved')
    expect(await comics.publishDueEpisodes()).toMatchObject([{ episodeId, episodeNumber: 1 }])
    expect((await read()).status).toBe(200)
  })
})

describe('from a new author to a reader of the catalog (slice 2 endpoints)', () => {
  it('shows the comic in the catalog and search, and lets the episode be read, only after the approval', async () => {
    const newcomerId = await fx.createUser()
    const newcomer = auth(app, fx.bearer(newcomerId))
    expect((await newcomer.post('/api/author/activate')).status).toBe(200)

    const created = await postComic(app, {
      authorization: fx.bearer(newcomerId),
      data: {
        title: 'Меч Титана',
        synopsis: 'Молодий коваль знаходить клинок.',
        genreIds: [GENRE.fantasy],
        credits: [{ name: 'Rebecca Wilson', role: 'Художник' }],
      },
    })
    const comicId: number = created.body.id
    const episodeId: number = (
      await newcomer.post(`/api/author/comics/${comicId}/episodes`).send({ title: 'Пролог', accessType: 'free' })
    ).body.id
    const picture = { filename: 'page.png', contentType: 'image/png' }
    await newcomer.put(`/api/author/episodes/${episodeId}/preview`).attach('preview', png(300, 400), picture)
    await newcomer.post(`/api/author/episodes/${episodeId}/pages`).attach('image', png(), picture)
    await newcomer.post(`/api/author/episodes/${episodeId}/pages`).attach('image', png(), picture)
    expect((await newcomer.post(`/api/author/episodes/${episodeId}/submit`)).status).toBe(200)

    const searches = [
      '/api/comics',
      '/api/comics?q=Титана',
      '/api/comics?q=Rebecca',
      '/api/comics?q=коваль',
      `/api/comics?genre=${GENRE.fantasy}`,
      '/api/comics?sort=popular',
    ]
    const idsAt = async (path: string) =>
      (await request(app).get(path)).body.items.map((item: { id: number }) => item.id)
    const episodeUrl = `/api/comics/${comicId}/episodes/1`

    // While it waits for the moderator it does not exist for the public, the moderator included.
    for (const path of searches) {
      expect(await idsAt(path), path).toEqual([])
    }
    expect((await request(app).get(`/api/comics/${comicId}`)).status).toBe(404)
    expect((await request(app).get(episodeUrl)).status).toBe(404)
    expect((await moderator.get(episodeUrl)).status).toBe(404)

    expect(await queueIds()).toEqual([episodeId])
    expect((await decide(episodeId, { verdict: 'approve' })).body.status).toBe('published')

    for (const path of searches) {
      expect(await idsAt(path), path).toEqual([comicId])
    }
    const detail = await request(app).get(`/api/comics/${comicId}`)
    expect(detail.body).toMatchObject({ title: 'Меч Титана', episodesCount: 1 })
    expect(detail.body.coverUrl).toContain('X-Amz-Signature=')

    const list = await request(app).get(`/api/comics/${comicId}/episodes`)
    expect(list.body.items).toEqual([expect.objectContaining({ number: 1, title: 'Пролог', access: 'free' })])

    const reading = await request(app).get(episodeUrl)
    expect(reading.body).toMatchObject({ locked: false, title: 'Пролог' })
    expect(reading.body.pages).toHaveLength(2)
    // Each link points at an object that the upload really stored.
    for (const page of reading.body.pages as { url: string }[]) {
      const path = decodeURIComponent(new URL(page.url).pathname)
      expect(storage.keys().some((key) => path.endsWith(key))).toBe(true)
    }
    expect((await request(app).post(`${episodeUrl}/view`)).body).toEqual({ counted: true })
  })

  it('gives the moderator no way into an approved paid episode', async () => {
    const { comicId, episodeId } = await submitted({ price: 10 })
    await decide(episodeId, { verdict: 'approve' })

    const res = await moderator.get(`/api/comics/${comicId}/episodes/1`)
    expect(res.body).toMatchObject({ locked: true, lockReason: 'moderator_cannot_purchase' })
    expect(res.body.pages).toBeUndefined()
    expect((await moderator.get(`/api/moderation/episodes/${episodeId}`)).status).toBe(404)
  })
})
