// Deleting and restoring in the author cabinet: what is hidden, what comes back, what never does, and what a project or an episode on moderation refuses.
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { auth } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let authorId: number
let author: AuthedApi
let moderator: AuthedApi

beforeEach(async () => {
  await fx.reset()
  ;({ app } = createTestApp(pool, { storage: createFakeStorage() }))
  authorId = await fx.createAuthor()
  author = auth(app, fx.bearer(authorId))
  moderator = auth(app, fx.bearer(await fx.moderatorId(), 'moderator'))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const hiddenFlag = async (episodeId: number) =>
  (await pool.query<{ hidden: boolean }>('SELECT is_hidden AS hidden FROM episode WHERE id = $1', [episodeId])).rows[0]!.hidden
const auditCount = async () =>
  (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM moderation_audit')).rows[0]!.n

const cabinet = async () => {
  const body = (await author.get('/api/author/comics')).body as {
    comics: {
      id: number
      episodes: { id: number; number: number; status: string }[]
      hiddenEpisodes: { id: number; number: number; status: string; restorable: boolean }[]
    }[]
  }
  return body.comics
}

/** A draft project with an episode that is on moderation, as an author's submission leaves it. */
async function submitted(number = 1) {
  const comicId = await fx.createComic({
    ownerId: authorId,
    status: 'draft',
    synopsis: 'Annotation',
    genres: [GENRE.noir],
    credits: [{ name: 'A. Writer' }],
  })
  const episodeId = await fx.createEpisode({ comicId, number, status: 'on_moderation', pages: 2 })
  return { comicId, episodeId }
}

const rule = (episodeId: number, body: object) =>
  moderator.post(`/api/moderation/episodes/${episodeId}/verdict`).send(body)

/** A published episode that a reader has bought, so deleting it can only hide it. */
async function purchasedEpisode(number = 1) {
  const comicId = await fx.createComic({ ownerId: authorId, status: 'published' })
  const episodeId = await fx.createEpisode({ comicId, number, price: 10, status: 'published' })
  const buyerId = await fx.createBuyer(0)
  await fx.purchase(buyerId, episodeId)
  return { comicId, episodeId, buyerId }
}

describe('deleting an episode that is on moderation', () => {
  it('is refused with a 409 and changes nothing', async () => {
    const { episodeId } = await submitted()

    const res = await author.delete(`/api/author/episodes/${episodeId}`)

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EPISODE_LOCKED')
    expect(res.body.error.message).toContain('на модерації')
    expect(await hiddenFlag(episodeId)).toBe(false)
    expect((await cabinet())[0]!.episodes.map((episode) => episode.id)).toEqual([episodeId])
  })

  it('is possible again once the moderator has returned it', async () => {
    const { episodeId } = await submitted()
    await rule(episodeId, { verdict: 'return', comment: 'Додайте сторінки' })

    const res = await author.delete(`/api/author/episodes/${episodeId}`)

    expect(res.body).toEqual({ result: 'hidden' })
  })
})

describe('deleting a project with an episode on moderation', () => {
  const queueIds = async () =>
    (await moderator.get('/api/moderation/queue')).body.items.map((item: { episodeId: number }) => item.episodeId)

  it('is refused with a 409 COMIC_LOCKED and changes nothing; the verdict still goes through', async () => {
    const { comicId, episodeId } = await submitted()

    const res = await author.delete(`/api/author/comics/${comicId}`)

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('COMIC_LOCKED')
    expect(res.body.error.message).toContain('на модерації')
    const rows = await pool.query<{ hidden: boolean }>('SELECT is_hidden AS hidden FROM comic WHERE id = $1', [comicId])
    expect(rows.rows).toEqual([{ hidden: false }])
    expect(await queueIds()).toEqual([episodeId])
    expect((await rule(episodeId, { verdict: 'approve' })).status).toBe(200)
  })

  it('is refused also when the project has history from an earlier verdict', async () => {
    const { comicId, episodeId } = await submitted()
    const earlier = await fx.createEpisode({ comicId, number: 2, status: 'returned', pages: 1 })
    await pool.query(
      `INSERT INTO moderation_audit (comic_id, episode_id, moderator_id, action, comment) VALUES ($1, $2, $3, 'returned', 'Ще раз')`,
      [comicId, earlier, await fx.moderatorId()],
    )

    expect((await author.delete(`/api/author/comics/${comicId}`)).status).toBe(409)
    expect(await queueIds()).toEqual([episodeId])
  })

  it('is possible again once the moderator has ruled (the project is then hidden, it has a verdict)', async () => {
    const { comicId, episodeId } = await submitted()
    await rule(episodeId, { verdict: 'return', comment: 'Додайте сторінки' })

    expect((await author.delete(`/api/author/comics/${comicId}`)).body).toEqual({ result: 'hidden' })
  })

  it('still removes a draft project whose episodes are only drafts', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 1 })

    expect((await author.delete(`/api/author/comics/${comicId}`)).body).toEqual({ result: 'deleted' })
  })
})

describe('restoring an episode the author hid', () => {
  it('lists it apart, keeps the buyer’s access, and brings it back with its number and status', async () => {
    const { comicId, episodeId, buyerId } = await purchasedEpisode(4)

    expect((await author.delete(`/api/author/episodes/${episodeId}`)).body).toEqual({ result: 'hidden' })

    const hidden = (await cabinet()).find((comic) => comic.id === comicId)!
    expect(hidden.episodes).toEqual([])
    expect(hidden.hiddenEpisodes).toEqual([{ id: episodeId, number: 4, title: 'Episode 4', status: 'published', restorable: true }])
    expect((await fx.accessOf(buyerId, episodeId))?.purchased).toBe(true)

    const res = await author.post(`/api/author/episodes/${episodeId}/restore`)

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'published' })
    expect(await hiddenFlag(episodeId)).toBe(false)
    const restored = (await cabinet()).find((comic) => comic.id === comicId)!
    expect(restored.hiddenEpisodes).toEqual([])
    expect(restored.episodes).toMatchObject([{ id: episodeId, number: 4, status: 'published' }])
    expect((await fx.accessOf(buyerId, episodeId))?.purchased).toBe(true)
  })

  it('is not refused because of the purchases', async () => {
    const { episodeId } = await purchasedEpisode()
    await author.delete(`/api/author/episodes/${episodeId}`)

    expect((await author.post(`/api/author/episodes/${episodeId}/restore`)).status).toBe(200)
  })

  it('brings back a returned episode as returned, with the comment, and it can be submitted again', async () => {
    const { episodeId } = await submitted()
    await rule(episodeId, { verdict: 'return', comment: 'Додайте сторінки' })
    await author.delete(`/api/author/episodes/${episodeId}`)
    const audits = await auditCount()

    const [comic] = await cabinet()
    expect(comic!.hiddenEpisodes).toMatchObject([{ id: episodeId, status: 'returned', restorable: true }])
    expect((await author.post(`/api/author/episodes/${episodeId}/restore`)).body).toEqual({ status: 'returned' })

    expect(await auditCount()).toBe(audits)
    const detail = (await author.get(`/api/author/episodes/${episodeId}`)).body
    expect(detail).toMatchObject({ status: 'returned', lastVerdict: { action: 'returned', comment: 'Додайте сторінки' } })
  })

  it('never brings back a rejected episode: it stays hidden and says why', async () => {
    const { episodeId } = await submitted()
    await rule(episodeId, { verdict: 'reject', comment: 'Порушення правил' })
    expect((await author.delete(`/api/author/episodes/${episodeId}`)).body).toEqual({ result: 'hidden' })

    const [comic] = await cabinet()
    expect(comic!.hiddenEpisodes).toMatchObject([{ id: episodeId, status: 'rejected', restorable: false }])

    const res = await author.post(`/api/author/episodes/${episodeId}/restore`)

    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EPISODE_LOCKED')
    expect(res.body.error.message).toContain('відхилено')
    expect(await hiddenFlag(episodeId)).toBe(true)
    expect((await cabinet())[0]!.episodes).toEqual([])
  })

  it('answers 404 for an episode that is not hidden, is gone, belongs to somebody else, or sits in a hidden project', async () => {
    const { comicId, episodeId } = await purchasedEpisode()
    const visible = await fx.createEpisode({ comicId, number: 2, status: 'published' })
    const restore = (api: AuthedApi, id: number) => api.post(`/api/author/episodes/${id}/restore`)

    expect((await restore(author, visible)).status).toBe(404)
    expect((await restore(author, 999_999)).status).toBe(404)

    await author.delete(`/api/author/episodes/${episodeId}`)
    const stranger = auth(app, fx.bearer(await fx.createAuthor()))
    expect((await restore(stranger, episodeId)).status).toBe(404)
    expect(await hiddenFlag(episodeId)).toBe(true)

    await pool.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])
    expect((await restore(author, episodeId)).status).toBe(404)
    expect(await hiddenFlag(episodeId)).toBe(true)
  })

  it('works once: a second restore finds nothing to restore', async () => {
    const { episodeId } = await purchasedEpisode()
    await author.delete(`/api/author/episodes/${episodeId}`)

    expect((await author.post(`/api/author/episodes/${episodeId}/restore`)).status).toBe(200)
    expect((await author.post(`/api/author/episodes/${episodeId}/restore`)).status).toBe(404)
  })

  it('lets only an author in', async () => {
    const { episodeId } = await purchasedEpisode()
    await author.delete(`/api/author/episodes/${episodeId}`)
    const path = `/api/author/episodes/${episodeId}/restore`

    expect((await request(app).post(path)).status).toBe(401)
    expect((await auth(app, fx.bearer(await fx.createUser())).post(path)).status).toBe(403)
    expect((await moderator.post(path)).status).toBe(403)
    expect(await hiddenFlag(episodeId)).toBe(true)
  })

  it('cannot delete a hidden episode again', async () => {
    const { episodeId } = await purchasedEpisode()
    await author.delete(`/api/author/episodes/${episodeId}`)

    expect((await author.delete(`/api/author/episodes/${episodeId}`)).status).toBe(404)
  })
})

describe('numbers of episodes', () => {
  it('keep their values: a hidden number is not reused and a gap stays after a restore', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'published' })
    const buyerId = await fx.createBuyer(0)
    const ids: number[] = []
    for (const number of [1, 2, 3]) {
      const id = await fx.createEpisode({ comicId, number, price: 10, status: 'published' })
      await fx.purchase(buyerId, id)
      ids.push(id)
    }
    await author.delete(`/api/author/episodes/${ids[1]}`)

    const created = await author.post(`/api/author/comics/${comicId}/episodes`).send({ title: 'Новий', accessType: 'free' })
    expect(created.body.number).toBe(4)

    const [comic] = await cabinet()
    expect(comic!.episodes.map((episode) => episode.number)).toEqual([1, 3, 4])
    expect(comic!.hiddenEpisodes.map((episode) => episode.number)).toEqual([2])

    await author.post(`/api/author/episodes/${ids[1]}/restore`)
    expect((await cabinet())[0]!.episodes.map((episode) => episode.number)).toEqual([1, 2, 3, 4])
  })
})
