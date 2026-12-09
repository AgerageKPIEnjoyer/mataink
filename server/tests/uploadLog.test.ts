// The log of refused uploads (ТЗ 4.5.2-02): every refusal of a file on the five upload endpoints, whichever stage
// refused it, leaves exactly one upload_rejected record with { userId, kind, code, status } and nothing else.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { auth, postComic } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { png } from './images.js'
import { createTestApp, createTestPool } from './testApp.js'

const MB = 1024 * 1024
const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let logLines: string[]
let tmp: string
let userId: number
let authorization: string
let me: AuthedApi
let episodeId: number

beforeEach(async () => {
  await fx.reset()
  tmp = await mkdtemp(join(tmpdir(), 'mataink-test-'))
  ;({ app, logLines } = createTestApp(pool, { storage: createFakeStorage(), uploadTmpDir: tmp }))
  userId = await fx.createAuthor()
  authorization = fx.bearer(userId)
  me = auth(app, authorization)
  const comicId = await fx.createComic({ ownerId: userId, status: 'draft' })
  episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 0, previewKey: null })
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

type LogRecord = Record<string, unknown>
const records = (event: string): LogRecord[] =>
  logLines.map((line) => JSON.parse(line) as LogRecord).filter((record) => record.event === event)
const rejections = () => records('upload_rejected')

/** What the record must carry: the user, the kind, and the code and status the client was told. */
const expectOneRefusal = (kind: string, res: { status: number; body: { error?: { code?: string } } }) => {
  const logged = rejections()
  expect(logged).toHaveLength(1)
  const { time, level, event, ...fields } = logged[0]!
  expect(typeof time).toBe('string')
  expect([level, event]).toEqual(['warn', 'upload_rejected'])
  expect(fields).toEqual({ userId, kind, code: res.body.error?.code, status: res.status })
}

const avatar = (bytes: Buffer, field = 'avatar') =>
  request(app).put('/api/profile/avatar').set('Authorization', authorization).attach(field, bytes, 'me.png')
const preview = (bytes: Buffer, field = 'preview') =>
  me.put(`/api/author/episodes/${episodeId}/preview`).attach(field, bytes, 'p.png')
const page = (bytes: Buffer, field = 'image') =>
  me.post(`/api/author/episodes/${episodeId}/pages`).attach(field, bytes, 'p.png')
const archive = (bytes: Buffer, field = 'archive') =>
  me.post(`/api/author/episodes/${episodeId}/archive`).attach(field, bytes, 'a.cbz')

describe('a file that is too large (413)', () => {
  it.each([
    ['cover', () => postComic(app, { authorization, cover: png(600, 900, 5 * MB + 1) })],
    ['preview', () => preview(png(400, 300, 5 * MB + 1))],
    ['page', () => page(png(100, 100, 10 * MB + 1))],
    ['avatar', () => avatar(png(100, 100, 2 * MB + 1))],
  ])('is logged once for the %s, when it is found while the bytes arrive', async (kind, send) => {
    const res = await send()
    expect(res.status).toBe(413)
    expectOneRefusal(kind, res)
  })

  it.each([
    ['preview', () => preview(png(400, 300, 8 * MB))],
    ['page', () => page(png(100, 100, 12 * MB))],
    ['avatar', () => avatar(png(100, 100, 3 * MB))],
  ])('is logged once for the %s, when the size of the request already tells', async (kind, send) => {
    const res = await send()
    expect(res.status).toBe(413)
    expectOneRefusal(kind, res)
  })

  it('is logged once for an archive over 200 MB', async () => {
    const huge = Buffer.alloc(200 * MB + 1024)
    huge.write('PK\x03\x04')
    const res = await archive(huge)
    expect(res.status).toBe(413)
    expectOneRefusal('archive', res)
  }, 60_000)
})

describe('other refusals of the request', () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])

  it.each([
    ['avatar', 'avatar', () => avatar(png(100, 100), 'photo')],
    ['preview', 'preview', () => preview(png(400, 300), 'photo')],
    ['page', 'page', () => page(png(100, 100), 'photo')],
    ['archive', 'archive', () => archive(zip, 'photo')],
  ])('logs a wrong field name once (%s)', async (kind, _name, send) => {
    const res = await send()
    expect(res.status).toBe(400)
    expectOneRefusal(kind, res)
  })

  it.each([
    ['avatar', () => request(app).put('/api/profile/avatar').set('Authorization', authorization).send({ a: 1 })],
    ['preview', () => me.put(`/api/author/episodes/${episodeId}/preview`).send({ a: 1 })],
    ['page', () => me.post(`/api/author/episodes/${episodeId}/pages`).send({ a: 1 })],
    ['archive', () => me.post(`/api/author/episodes/${episodeId}/archive`).send({ a: 1 })],
    ['cover', () => me.post('/api/author/comics').send({ a: 1 })],
  ])('logs a request that is not a form once (%s)', async (kind, send) => {
    const res = await send()
    expect(res.status).toBe(415)
    expectOneRefusal(kind, res)
  })

  it('logs a second file once', async () => {
    const res = await me
      .post(`/api/author/episodes/${episodeId}/archive`)
      .attach('archive', zip, 'a.cbz')
      .attach('archive', zip, 'b.cbz')
    expect(res.status).toBe(400)
    expectOneRefusal('archive', res)
  })

  it('logs a form without the file once, for the avatar and for the cover', async () => {
    const empty = await request(app).put('/api/profile/avatar').set('Authorization', authorization).field('x', 'y')
    expect(empty.status).toBe(400)
    expectOneRefusal('avatar', empty)

    logLines.length = 0
    const noCover = await postComic(app, { authorization, cover: null })
    expect(noCover.status).toBe(400)
    expectOneRefusal('cover', noCover)
  })

  it('logs an unknown text field of a project form once, as a refusal of the cover form', async () => {
    const res = await postComic(app, { authorization, extraField: ['surprise', '1'] })
    expect(res.status).toBe(400)
    expectOneRefusal('cover', res)
  })
})

describe('what is not written twice, or not at all', () => {
  it('a refusal of the content check is still one record', async () => {
    const res = await avatar(Buffer.from('not a picture'))
    expect(res.status).toBe(415)
    expectOneRefusal('avatar', res)

    logLines.length = 0
    const refusedPage = await page(Buffer.from('not a picture'))
    expect(refusedPage.status).toBe(415)
    expectOneRefusal('page', refusedPage)
  })

  it('an accepted upload writes upload_accepted and no upload_rejected', async () => {
    expect((await avatar(png(100, 100))).status).toBe(200)
    expect((await page(png(100, 100))).status).toBe(201)
    expect(rejections()).toEqual([])
    expect(records('upload_accepted').map((record) => record.kind)).toEqual(['avatar', 'page'])
  })

  it('a refusal without a signed-in user is not logged', async () => {
    const guest = await request(app).put('/api/profile/avatar').attach('avatar', png(100, 100, 3 * MB), 'me.png')
    expect(guest.status).toBe(401)
    const badToken = await request(app)
      .post(`/api/author/episodes/${episodeId}/pages`)
      .set('Authorization', 'Bearer not-a-token')
      .attach('image', png(100, 100), 'p.png')
    expect(badToken.status).toBe(401)
    expect(rejections()).toEqual([])
  })

  it('a refusal of rights is not a refusal of a file', async () => {
    const reader = auth(app, fx.bearer(await fx.createUser()))
    const res = await reader.post(`/api/author/episodes/${episodeId}/pages`).attach('image', png(100, 100), 'p.png')
    expect(res.status).toBe(403)
    expect(rejections()).toEqual([])
  })

  it('no file name, content, address or token reaches the log', async () => {
    const name = 'private-holiday-4242.png'
    const marker = 'SECRET-CONTENT-MARKER'
    await request(app)
      .put('/api/profile/avatar')
      .set('Authorization', authorization)
      .attach('avatar', Buffer.from(marker), name)
    await request(app)
      .put('/api/profile/avatar')
      .set('Authorization', authorization)
      .attach('avatar', png(100, 100, 3 * MB), name)
    await me.post(`/api/author/episodes/${episodeId}/pages`).attach('photo', Buffer.from(marker), name)

    expect(rejections()).toHaveLength(3)
    const log = logLines.join('\n')
    for (const secret of [name, marker, authorization.slice('Bearer '.length), '127.0.0.1', '::1', 'example.com']) {
      expect(log).not.toContain(secret)
    }
    expect(rejections().every((record) => !('ip' in record))).toBe(true)
  })
})
