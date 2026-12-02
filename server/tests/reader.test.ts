// GET /api/comics/:comicId/episodes/:number: reading, locked episodes and neighbours.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let ownerId: number
let comicId: number

beforeEach(async () => {
  await fx.reset()
  ownerId = await fx.createAuthor()
  comicId = await fx.createComic({ ownerId, title: 'Reader test' })
  app = createTestApp(pool).app
})

// Leave nothing behind for the other test files, which share this database.
afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const read = (number: number | string, authorization?: string, comic: number | string = comicId) => {
  const req = request(app).get(`/api/comics/${comic}/episodes/${number}`)
  return authorization ? req.set('Authorization', authorization) : req
}

describe('free episodes', () => {
  it('give a guest signed links to the pages, valid for at most 15 minutes', async () => {
    await fx.createEpisode({ comicId, number: 1, title: 'Prologue', pages: 4 })

    const res = await read(1)

    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('private, no-store')
    expect(res.body).toMatchObject({
      comicId,
      comicTitle: 'Reader test',
      number: 1,
      title: 'Prologue',
      access: 'free',
      price: null,
      prevNumber: null,
      nextNumber: null,
      locked: false,
    })
    expect(res.body.pages.map((page: { pageNumber: number }) => page.pageNumber)).toEqual([1, 2, 3, 4])
    for (const page of res.body.pages) {
      const url = new URL(page.url)
      expect(Number(url.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(900)
      expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy()
    }
    expect(new Set(res.body.pages.map((page: { url: string }) => page.url)).size).toBe(4)
  })

  it('never expose storage keys outside the signed links', async () => {
    await fx.createEpisode({ comicId, number: 1, pages: 2 })

    const res = await read(1)
    let text = JSON.stringify(res.body)
    for (const page of res.body.pages) {
      text = text.replaceAll(JSON.stringify(page.url).slice(1, -1), '<url>')
    }

    expect(text).not.toMatch(/storage_?key|"key"/i)
    expect(text).not.toContain('pages/')
    expect(Object.keys(res.body.pages[0]).sort()).toEqual(['pageNumber', 'url'])
  })

  it('can be read by a moderator', async () => {
    await fx.createEpisode({ comicId, number: 1 })

    const res = await read(1, fx.bearer(await fx.moderatorId(), 'moderator'))

    expect(res.body.locked).toBe(false)
  })
})

describe('paid episodes', () => {
  let paid: number

  beforeEach(async () => {
    paid = await fx.createEpisode({ comicId, number: 2, price: 10, title: 'Paid one' })
  })

  const expectLocked = (res: request.Response, reason: string) => {
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ number: 2, title: 'Paid one', access: 'paid', price: 10, locked: true, lockReason: reason })
    expect(res.body).not.toHaveProperty('pages')
    // The preview (public in the episode list too) is the only signed link; there is nothing about the pages.
    const { previewUrl, pageCount, ...rest } = res.body
    expect(pageCount).toBe(3)
    expect(previewUrl).toContain(`previews/${comicId}/2`)
    expect(previewUrl).not.toContain('pages/')
    expect(JSON.stringify(rest)).not.toMatch(/X-Amz|pages\/|storage/i)
  }

  it('are locked for a guest', async () => {
    expectLocked(await read(2), 'login_required')
  })

  it('are locked for a reader who has not bought them', async () => {
    expectLocked(await read(2, fx.bearer(await fx.createUser())), 'purchase_required')
  })

  it('are open to the author of the comic without a purchase', async () => {
    const res = await read(2, fx.bearer(ownerId))

    expect(res.body.locked).toBe(false)
    expect(res.body.pages).toHaveLength(3)
  })

  it('are locked for another author', async () => {
    expectLocked(await read(2, fx.bearer(await fx.createAuthor())), 'purchase_required')
  })

  it('do not open an unreleased or hidden episode to the author', async () => {
    await fx.createEpisode({ comicId, number: 3, price: 10, status: 'draft' })
    await fx.createEpisode({ comicId, number: 4, price: 10, isHidden: true })

    expect((await read(3, fx.bearer(ownerId))).status).toBe(404)
    expect((await read(4, fx.bearer(ownerId))).status).toBe(404)
  })

  it('report no preview when there is none', async () => {
    await fx.createEpisode({ comicId, number: 5, price: 10, previewKey: null, pages: 7 })

    expect((await read(5)).body).toMatchObject({ locked: true, previewUrl: null, pageCount: 7 })
  })

  it('are locked for a moderator, with their own reason', async () => {
    expectLocked(await read(2, fx.bearer(await fx.moderatorId(), 'moderator')), 'moderator_cannot_purchase')
  })

  it('give their pages to the reader who bought them', async () => {
    const buyer = await fx.createUser()
    await fx.purchase(buyer, paid)

    const res = await read(2, fx.bearer(buyer))

    expect(res.body.locked).toBe(false)
    expect(res.body.pages).toHaveLength(3)
    expect((await read(2, fx.bearer(await fx.createUser()))).body.locked).toBe(true)
  })

  it('stay locked when somebody else bought them', async () => {
    await fx.purchase(await fx.createUser(), paid)

    expectLocked(await read(2), 'login_required')
  })
})

describe('neighbouring episodes', () => {
  it('are the nearest episodes the viewer can see', async () => {
    await fx.createEpisode({ comicId, number: 1 })
    await fx.createEpisode({ comicId, number: 2 })
    const hidden = await fx.createEpisode({ comicId, number: 3, isHidden: true, price: 10 })
    await fx.createEpisode({ comicId, number: 4, status: 'draft' })
    await fx.createEpisode({ comicId, number: 5, status: 'approved', publishAt: '2999-01-01' })
    await fx.createEpisode({ comicId, number: 6 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, hidden)

    const neighbours = async (number: number, authorization?: string) => {
      const { prevNumber, nextNumber } = (await read(number, authorization)).body
      return [prevNumber, nextNumber]
    }

    expect(await neighbours(1)).toEqual([null, 2])
    expect(await neighbours(2)).toEqual([1, 6])
    expect(await neighbours(6)).toEqual([2, null])
    expect(await neighbours(2, fx.bearer(buyer))).toEqual([1, 3])
    expect(await neighbours(6, fx.bearer(buyer))).toEqual([3, null])
  })
})

describe('visibility', () => {
  it('answers 404 for an episode that does not exist, is not released or is hidden', async () => {
    await fx.createEpisode({ comicId, number: 1 })
    await fx.createEpisode({ comicId, number: 2, status: 'draft' })
    await fx.createEpisode({ comicId, number: 3, status: 'on_moderation' })
    await fx.createEpisode({ comicId, number: 4, status: 'rejected' })
    await fx.createEpisode({ comicId, number: 5, status: 'approved', publishAt: '2999-01-01' })
    await fx.createEpisode({ comicId, number: 6, isHidden: true })

    for (const number of [2, 3, 4, 5, 6, 7, 0, 'abc', '1.5', '99999999999']) {
      const res = await read(number)
      expect(res.status, String(number)).toBe(404)
      expect(res.body.error.code).toBe('NOT_FOUND')
    }
  })

  it('lets a buyer read a hidden episode, and nobody else', async () => {
    const hidden = await fx.createEpisode({ comicId, number: 1, isHidden: true, price: 10 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, hidden)

    expect((await read(1, fx.bearer(buyer))).body.locked).toBe(false)
    expect((await read(1, fx.bearer(await fx.createUser()))).status).toBe(404)
    expect((await read(1)).status).toBe(404)
  })

  it('does not let a purchase open an episode that was never released', async () => {
    const draft = await fx.createEpisode({ comicId, number: 1, status: 'draft', price: 10 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, draft)

    expect((await read(1, fx.bearer(buyer))).status).toBe(404)
  })

  it('answers 404 for episodes of a draft or hidden comic, except for buyers of a hidden one', async () => {
    const draftComic = await fx.createComic({ ownerId, status: 'draft' })
    await fx.createEpisode({ comicId: draftComic, number: 1 })
    const hiddenComic = await fx.createComic({ ownerId, isHidden: true })
    await fx.createEpisode({ comicId: hiddenComic, number: 1 })
    const bought = await fx.createEpisode({ comicId: hiddenComic, number: 2, price: 10 })
    const buyer = await fx.createUser()
    await fx.purchase(buyer, bought)

    expect((await read(1, undefined, draftComic)).status).toBe(404)
    expect((await read(1, undefined, hiddenComic)).status).toBe(404)
    expect((await read(1, fx.bearer(buyer), hiddenComic)).status).toBe(404)
    expect((await read(2, fx.bearer(buyer), hiddenComic)).body.locked).toBe(false)
  })

  it('answers 401 to an invalid token', async () => {
    await fx.createEpisode({ comicId, number: 1 })

    expect((await read(1, 'Bearer garbage')).status).toBe(401)
  })
})
