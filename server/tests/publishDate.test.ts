// The publication date of an episode: not in the past, not more than six calendar months ahead, and only a date that
// is being CHANGED is checked (a stored date may have passed since it was typed).
import type { Express } from 'express'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { addCalendarMonths, CONTENT_MESSAGES, publishAtLimit } from '@mataink/shared'
import { auth } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let me: AuthedApi
let authorId: number
let comicId: number

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const iso = (ms: number): string => new Date(ms).toISOString()

beforeEach(async () => {
  await fx.reset()
  ;({ app } = createTestApp(pool, { storage: createFakeStorage() }))
  authorId = await fx.createAuthor()
  me = auth(app, fx.bearer(authorId))
  comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const create = (publishAt: string) => me.post(`/api/author/comics/${comicId}/episodes`).send({ title: 'A', accessType: 'free', publishAt })
const edit = (id: number, body: object) => me.patch(`/api/author/episodes/${id}`).send(body)
const storedDate = async (id: number): Promise<string | null> => {
  const result = await pool.query<{ publishAt: Date | null }>('SELECT publish_at AS "publishAt" FROM episode WHERE id = $1', [id])
  return result.rows[0]!.publishAt?.toISOString() ?? null
}

describe('addCalendarMonths (the limit is calendar months, not 180 days)', () => {
  it.each([
    ['2026-12-09T10:00:00.000Z', '2027-06-09T10:00:00.000Z'],
    ['2026-08-31T10:00:00.000Z', '2027-02-28T10:00:00.000Z'],
    ['2027-08-31T10:00:00.000Z', '2028-02-29T10:00:00.000Z'],
    ['2026-12-31T23:59:00.000Z', '2027-06-30T23:59:00.000Z'],
    ['2026-01-31T00:00:00.000Z', '2026-07-31T00:00:00.000Z'],
  ])('%s + 6 months = %s', (from, expected) => {
    expect(iso(addCalendarMonths(Date.parse(from), 6))).toBe(expected)
  })
})

describe('creating an episode with a publication date', () => {
  it('accepts a date just inside the limit', async () => {
    const res = await create(iso(publishAtLimit() - HOUR))
    expect(res.status).toBe(201)
  })

  it('refuses a date just outside the limit, in the same 400 style as the past rule', async () => {
    const tooFar = await create(iso(publishAtLimit() + HOUR))
    const past = await create(iso(Date.now() - HOUR))
    expect(tooFar.status).toBe(400)
    expect(tooFar.body.error.code).toBe(past.body.error.code)
    expect(tooFar.body.error.fields).toEqual({ publishAt: CONTENT_MESSAGES.publishAtTooFar })
    expect(past.body.error.fields).toEqual({ publishAt: CONTENT_MESSAGES.publishAtPast })
  })

  it.each([
    ['in the year 5203', '5203-01-01T00:00:00.000Z'],
    ['a year ahead', iso(Date.now() + 366 * 24 * HOUR)],
    ['seven months ahead', iso(addCalendarMonths(Date.now(), 7))],
  ])('refuses a date %s and stores nothing', async (_name, publishAt) => {
    const res = await create(publishAt)
    expect(res.status).toBe(400)
    expect(res.body.error.fields.publishAt).toBe(CONTENT_MESSAGES.publishAtTooFar)
    const rows = await pool.query('SELECT 1 FROM episode')
    expect(rows.rowCount).toBe(0)
  })
})

describe('changing the date of a draft', () => {
  it('applies the same limits to a changed date', async () => {
    const id = await fx.createEpisode({ comicId, number: 1, status: 'draft' })
    expect((await edit(id, { publishAt: iso(publishAtLimit() - HOUR) })).status).toBe(204)
    const far = await edit(id, { publishAt: iso(publishAtLimit() + HOUR) })
    expect(far.status).toBe(400)
    expect(far.body.error.fields.publishAt).toBe(CONTENT_MESSAGES.publishAtTooFar)
    expect((await edit(id, { publishAt: '5203-06-01T00:00:00.000Z' })).status).toBe(400)
    const past = await edit(id, { publishAt: iso(Date.now() - 2 * HOUR) })
    expect(past.status).toBe(400)
    expect(past.body.error.fields.publishAt).toBe(CONTENT_MESSAGES.publishAtPast)
  })

  it('refuses a CHANGED date in the past but accepts the stored one unchanged', async () => {
    const stored = '2020-01-01T00:00:17.421Z'
    const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', publishAt: stored })
    // The same date, a new title: the date is not being set now.
    expect((await edit(id, { title: 'Renamed', publishAt: stored })).status).toBe(204)
    expect(await storedDate(id)).toBe(stored)
    // Another date in the past is a change, and is refused.
    const changed = await edit(id, { publishAt: '2020-02-02T00:00:00.000Z' })
    expect(changed.status).toBe(400)
    expect(changed.body.error.fields.publishAt).toBe(CONTENT_MESSAGES.publishAtPast)
    expect(await storedDate(id)).toBe(stored)
  })

  it('does not hold a row that is beyond the limit already against an unchanged date', async () => {
    const stored = '2031-03-01T00:00:00.000Z'
    const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', publishAt: stored })
    expect((await edit(id, { title: 'Still fine', publishAt: stored })).status).toBe(204)
    expect((await edit(id, { publishAt: '2031-03-02T00:00:00.000Z' })).status).toBe(400)
  })

  it('clears the date with null', async () => {
    const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', publishAt: iso(Date.now() + 24 * HOUR) })
    expect((await edit(id, { publishAt: null })).status).toBe(204)
    expect(await storedDate(id)).toBeNull()
  })
})

describe('the price of an episode whose date has passed (only the price may change after approval)', () => {
  const passedDates = [
    ['whole minute', '2020-01-01T00:00:00.000Z'],
    ['with seconds and milliseconds', '2020-01-01T00:00:17.421Z'],
  ] as const

  it.each(passedDates)('a published episode accepts a new price; its date is %s', async (_name, stored) => {
    const id = await fx.createEpisode({ comicId, number: 1, status: 'published', price: 10, publishAt: stored })
    expect((await edit(id, { accessType: 'paid', price: 25 })).status).toBe(204)
    const row = (await pool.query('SELECT price FROM episode WHERE id = $1', [id])).rows[0]
    expect(row.price).toBe(25)
    expect(await storedDate(id)).toBe(stored)
  })

  it('a published episode accepts the price together with its unchanged date', async () => {
    const stored = '2020-01-01T00:00:17.421Z'
    const id = await fx.createEpisode({ comicId, number: 1, status: 'published', price: 10, publishAt: stored })
    const detail = await me.get(`/api/author/episodes/${id}`)
    expect(detail.body.publishAt).toBe(stored)
    expect((await edit(id, { price: 12, publishAt: detail.body.publishAt })).status).toBe(204)
  })

  it('an approved episode whose date has just passed (the job has not run yet) accepts a new price', async () => {
    const id = await fx.createEpisode({ comicId, number: 1, status: 'approved', price: 10, publishAt: iso(Date.now() - 30_000) })
    expect((await edit(id, { price: 11 })).status).toBe(204)
    // Even when the date has passed by more than the clock tolerance.
    const later = await fx.createEpisode({ comicId, number: 2, status: 'approved', price: 10, publishAt: iso(Date.now() - 3 * HOUR) })
    expect((await edit(later, { price: 11 })).status).toBe(204)
    const status = (await pool.query('SELECT status FROM episode WHERE id = $1', [later])).rows[0]
    expect(status.status).toBe('approved')
  })

  it('still refuses to change the date of a published or approved episode', async () => {
    for (const [index, status] of (['published', 'approved'] as const).entries()) {
      const stored = iso(Date.now() - 3 * HOUR)
      const id = await fx.createEpisode({ comicId, number: index + 1, status, price: 10, publishAt: stored })
      for (const publishAt of [iso(Date.now() + 24 * HOUR), iso(Date.now() - 5 * HOUR), null]) {
        const res = await edit(id, { publishAt })
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('EPISODE_LOCKED')
      }
      expect(await storedDate(id)).toBe(stored)
    }
  })
})
