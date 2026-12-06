// /api/author: becoming an author, projects, episodes, and the road to «Подати на модерацію».
import type { Express } from 'express'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { auth, futureIso, patchComic, postComic, validComic } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import type { FakeStorage } from './fakeStorage.js'
import { createFixtures, GENRE } from './fixtures.js'
import { jpeg, png } from './images.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let storage: FakeStorage
let logLines: string[]
let authorId: number
let me: AuthedApi

beforeEach(async () => {
  await fx.reset()
  storage = createFakeStorage()
  ;({ app, logLines } = createTestApp(pool, { storage }))
  authorId = await fx.createAuthor()
  me = auth(app, fx.bearer(authorId))
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper: rows are inspected, not typed
const rowOf = async (sql: string, params: unknown[] = []): Promise<Record<string, any>[]> =>
  (await pool.query(sql, params)).rows

/** A project that is ready to submit: cover, annotation, genre, credit, plus a draft episode with a preview and a page. */
async function readyEpisode(ownerId = authorId) {
  const comicId = await fx.createComic({
    ownerId,
    status: 'draft',
    genres: [GENRE.noir],
    credits: [{ name: 'A. Writer' }],
    synopsis: 'Annotation',
  })
  const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft', price: null, pages: 1 })
  return { comicId, episodeId }
}

describe('POST /api/author/activate', () => {
  it('turns a reader into an author, once', async () => {
    const readerId = await fx.createUser()
    const first = await auth(app, fx.bearer(readerId)).post('/api/author/activate')
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ isAuthor: true, created: true })
    const second = await auth(app, fx.bearer(readerId)).post('/api/author/activate')
    expect(second.body).toEqual({ isAuthor: true, created: false })
    expect(await rowOf('SELECT 1 FROM author_profile WHERE user_id = $1', [readerId])).toHaveLength(1)
  })

  it('is closed to guests and moderators', async () => {
    expect((await request(app).post('/api/author/activate')).status).toBe(401)
    const moderatorId = await fx.moderatorId()
    const res = await auth(app, fx.bearer(moderatorId, 'moderator')).post('/api/author/activate')
    expect(res.status).toBe(403)
    expect(await rowOf('SELECT 1 FROM author_profile WHERE user_id = $1', [moderatorId])).toHaveLength(0)
  })

  it('refuses a token of an account that no longer exists', async () => {
    const res = await auth(app, fx.bearer(99_999_999)).post('/api/author/activate')
    expect(res.status).toBe(403)
  })
})

describe('who may use the cabinet', () => {
  it('refuses guests, readers without a profile, and moderators', async () => {
    expect((await request(app).get('/api/author/comics')).status).toBe(401)

    const readerId = await fx.createUser()
    const reader = await auth(app, fx.bearer(readerId)).get('/api/author/comics')
    expect(reader.status).toBe(403)
    expect(reader.body.error.code).toBe('AUTHOR_REQUIRED')

    const moderator = await auth(app, fx.bearer(await fx.moderatorId(), 'moderator')).get('/api/author/comics')
    expect(moderator.status).toBe(403)
  })

  it('looks the profile up on every request: a token issued before activation works after it', async () => {
    const readerId = await fx.createUser()
    const reader = auth(app, fx.bearer(readerId))
    expect((await reader.get('/api/author/comics')).status).toBe(403)
    await reader.post('/api/author/activate')
    expect((await reader.get('/api/author/comics')).status).toBe(200)
  })

  it('sends no-store with every answer', async () => {
    expect((await me.get('/api/author/comics')).headers['cache-control']).toBe('no-store')
  })
})

describe('POST /api/author/comics', () => {
  it('creates a draft with genres, credits and a cover in storage', async () => {
    const res = await postComic(app, { authorization: fx.bearer(authorId) })
    expect(res.status).toBe(201)

    const [comic] = await rowOf('SELECT * FROM comic WHERE id = $1', [res.body.id])
    expect(comic).toMatchObject({ owner_id: authorId, title: 'Ascend of Titanblade', status: 'draft', is_hidden: false })
    expect(comic!.cover_url).toMatch(/^covers\/[0-9a-f-]{36}$/)
    expect(storage.keys()).toEqual([comic!.cover_url])
    expect(storage.objects.get(comic!.cover_url)?.contentType).toBe('image/png')
    expect(await rowOf('SELECT genre_id FROM comic_genre WHERE comic_id = $1 ORDER BY genre_id', [res.body.id])).toEqual([
      { genre_id: GENRE.action },
      { genre_id: GENRE.fantasy },
    ])
    expect(await rowOf('SELECT person_name, credit_role FROM comic_credit WHERE comic_id = $1', [res.body.id])).toEqual([
      { person_name: 'Rebecca Wilson', credit_role: 'Сценарист' },
    ])
  })

  it('accepts an empty annotation in a draft', async () => {
    const res = await postComic(app, { authorization: fx.bearer(authorId), data: validComic({ synopsis: '' }) })
    expect(res.status).toBe(201)
  })

  it.each([
    ['an emoji in the title', { title: 'Hero 😀' }, 'title'],
    ['a title over 100 characters', { title: 'a'.repeat(101) }, 'title'],
    ['an empty title', { title: '   ' }, 'title'],
    ['an annotation over 2000 characters', { synopsis: 'a'.repeat(2001) }, 'synopsis'],
    ['a symbol outside the allowed set', { synopsis: 'Price <b>' }, 'synopsis'],
    ['no genres', { genreIds: [] }, 'genreIds'],
    ['four genres', { genreIds: [1, 2, 3, 4] }, 'genreIds'],
    ['a repeated genre', { genreIds: [1, 1] }, 'genreIds'],
    ['an unknown genre', { genreIds: [999] }, 'genreIds'],
    ['no credits', { credits: [] }, 'credits'],
    ['21 credits', { credits: Array.from({ length: 21 }, (_, i) => ({ name: `Person ${i}`, role: 'Художник' })) }, 'credits'],
  ])('rejects %s', async (_name, overrides, field) => {
    const res = await postComic(app, { authorization: fx.bearer(authorId), data: validComic(overrides) })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(res.body.error.fields).toHaveProperty(field)
    expect(await rowOf('SELECT 1 FROM comic')).toHaveLength(0)
    expect(storage.keys()).toEqual([])
  })

  it('rejects a missing cover, a text cover, a huge cover and a too wide cover', async () => {
    const authorization = fx.bearer(authorId)
    expect((await postComic(app, { authorization, cover: null })).status).toBe(400)
    expect((await postComic(app, { authorization, cover: Buffer.from('<script>alert(1)</script>') })).status).toBe(415)
    expect((await postComic(app, { authorization, cover: png(600, 900, 5 * 1024 * 1024 + 1) })).status).toBe(413)
    expect((await postComic(app, { authorization, cover: png(2401, 900) })).status).toBe(400)
    expect((await postComic(app, { authorization, cover: png(2400, 900) })).status).toBe(201)
  })

  it('rejects malformed data, unknown fields and a JSON body', async () => {
    const authorization = fx.bearer(authorId)
    expect((await postComic(app, { authorization, rawData: '{not json' })).status).toBe(400)
    expect((await postComic(app, { authorization, extraField: ['role', 'moderator'] })).status).toBe(400)
    expect((await me.post('/api/author/comics').send(validComic())).status).toBe(415)
  })

  it('removes the uploaded cover when the database refuses the project', async () => {
    // The profile can disappear after the guard has looked it up: the foreign key then refuses the project.
    const guarded = createTestApp(pool, { storage })
    await pool.query('DELETE FROM author_profile WHERE user_id = $1', [authorId])
    const res = await postComic(guarded.app, { authorization: fx.bearer(authorId) })
    expect(res.status).toBe(403)
    expect(storage.keys()).toEqual([])
  })
})

describe('reading and editing a project', () => {
  it('shows only your own projects', async () => {
    const mine = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const otherId = await fx.createAuthor()
    const theirs = await fx.createComic({ ownerId: otherId, status: 'draft' })

    const list = await me.get('/api/author/comics')
    expect(list.body.comics.map((comic: { id: number }) => comic.id)).toEqual([mine])
    expect((await me.get(`/api/author/comics/${mine}`)).status).toBe(200)
    for (const attempt of [
      me.get(`/api/author/comics/${theirs}`),
      me.delete(`/api/author/comics/${theirs}`),
      patchComic(app, theirs, { authorization: fx.bearer(authorId) }),
    ]) {
      expect((await attempt).status).toBe(404)
    }
    expect(await rowOf('SELECT 1 FROM comic WHERE id = $1', [theirs])).toHaveLength(1)
  })

  it('changes a draft and swaps the cover, removing the old object', async () => {
    const created = await postComic(app, { authorization: fx.bearer(authorId) })
    const [{ cover_url: oldKey }] = (await rowOf('SELECT cover_url FROM comic WHERE id = $1', [created.body.id])) as [
      { cover_url: string },
    ]

    const res = await patchComic(app, created.body.id, {
      authorization: fx.bearer(authorId),
      data: validComic({ title: 'Renamed', genreIds: [GENRE.noir], credits: [{ name: 'New Artist', role: 'Художник' }] }),
      cover: jpeg(500, 700),
    })
    expect(res.status).toBe(204)
    const [comic] = await rowOf('SELECT title, cover_url FROM comic WHERE id = $1', [created.body.id])
    expect(comic!.title).toBe('Renamed')
    expect(comic!.cover_url).not.toBe(oldKey)
    expect(storage.keys()).toEqual([comic!.cover_url])
    expect(await rowOf('SELECT genre_id FROM comic_genre WHERE comic_id = $1', [created.body.id])).toEqual([
      { genre_id: GENRE.noir },
    ])
  })

  it('keeps the cover when none is sent', async () => {
    const created = await postComic(app, { authorization: fx.bearer(authorId) })
    const before = storage.keys()
    const res = await patchComic(app, created.body.id, { authorization: fx.bearer(authorId), cover: null })
    expect(res.status).toBe(204)
    expect(storage.keys()).toEqual(before)
  })

  it('is locked once the project is published or an episode is on moderation', async () => {
    const published = await fx.createComic({ ownerId: authorId, status: 'published' })
    const res = await patchComic(app, published, { authorization: fx.bearer(authorId), cover: null })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('COMIC_LOCKED')

    const { comicId } = await readyEpisode()
    await pool.query("UPDATE episode SET status = 'on_moderation' WHERE comic_id = $1", [comicId])
    const second = await patchComic(app, comicId, { authorization: fx.bearer(authorId), cover: null })
    expect(second.status).toBe(409)
    expect((await me.get(`/api/author/comics/${comicId}`)).body.editable).toBe(false)
  })

  it('does not send a new cover to storage when the project is locked', async () => {
    const published = await fx.createComic({ ownerId: authorId, status: 'published' })
    await patchComic(app, published, { authorization: fx.bearer(authorId), cover: png() })
    expect(storage.putCalls).toBe(0)
  })
})

describe('episodes', () => {
  let comicId: number
  beforeEach(async () => {
    comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
  })

  const create = (body: unknown, id: number | string = comicId) =>
    me.post(`/api/author/comics/${id}/episodes`).send(body as object)

  it('creates drafts with consecutive numbers', async () => {
    const first = await create({ title: 'Пролог', accessType: 'free' })
    const second = await create({ title: 'Chapter 2', accessType: 'paid', price: 30 })
    expect(first.status).toBe(201)
    expect([first.body.number, second.body.number]).toEqual([1, 2])
    const [row] = await rowOf('SELECT status, access_type, price FROM episode WHERE id = $1', [second.body.id])
    expect(row).toEqual({ status: 'draft', access_type: 'paid', price: 30 })
  })

  it('gives parallel creations different numbers', async () => {
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, i) => create({ title: `Part ${i}`, accessType: 'free' })),
    )
    expect(answers.map((res) => res.status)).toEqual(Array(6).fill(201))
    expect(answers.map((res) => res.body.number).sort()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it.each([
    ['a paid episode without a price', { title: 'A', accessType: 'paid' }],
    ['a price of 0', { title: 'A', accessType: 'paid', price: 0 }],
    ['a price of 101', { title: 'A', accessType: 'paid', price: 101 }],
    ['a fractional price', { title: 'A', accessType: 'paid', price: 1.5 }],
    ['a price on a free episode', { title: 'A', accessType: 'free', price: 5 }],
    ['an unknown access type', { title: 'A', accessType: 'vip' }],
    ['an emoji in the title', { title: 'A 🔥', accessType: 'free' }],
    ['a date in the past', { title: 'A', accessType: 'free', publishAt: '2020-01-01T00:00:00Z' }],
    ['a date that is not a date', { title: 'A', accessType: 'free', publishAt: 'tomorrow' }],
  ])('rejects %s', async (_name, body) => {
    const res = await create(body)
    expect(res.status).toBe(400)
    expect(await rowOf('SELECT 1 FROM episode')).toHaveLength(0)
  })

  it('stores a publish date in the future', async () => {
    const publishAt = futureIso()
    const res = await create({ title: 'Later', accessType: 'free', publishAt })
    expect(res.status).toBe(201)
    const detail = await me.get(`/api/author/episodes/${res.body.id}`)
    expect(detail.body.publishAt).toBe(publishAt)
  })

  it("will not add an episode to someone else's project", async () => {
    const other = await fx.createComic({ ownerId: await fx.createAuthor(), status: 'draft' })
    expect((await create({ title: 'A', accessType: 'free' }, other)).status).toBe(404)
    expect((await create({ title: 'A', accessType: 'free' }, 'abc')).status).toBe(404)
  })

  describe('editing', () => {
    const edit = (id: number, body: unknown) => me.patch(`/api/author/episodes/${id}`).send(body as object)

    it('changes every field of a draft, including free <-> paid', async () => {
      const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', price: null })
      expect((await edit(id, { title: 'New', accessType: 'paid', price: 40 })).status).toBe(204)
      expect((await edit(id, { accessType: 'free' })).status).toBe(204)
      const [row] = await rowOf('SELECT title, access_type, price FROM episode WHERE id = $1', [id])
      expect(row).toEqual({ title: 'New', access_type: 'free', price: null })
    })

    it('checks the result as a whole: free -> paid needs a price', async () => {
      const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', price: null })
      const res = await edit(id, { accessType: 'paid' })
      expect(res.status).toBe(400)
      expect(res.body.error.fields).toHaveProperty('price')
    })

    it('lets an approved or published episode change its price only, at once', async () => {
      for (const status of ['approved', 'published'] as const) {
        const id = await fx.createEpisode({ comicId, number: status === 'approved' ? 1 : 2, status, price: 10 })
        expect((await edit(id, { price: 25 })).status).toBe(204)
        expect((await edit(id, { accessType: 'free' })).status).toBe(204)
        expect((await edit(id, { accessType: 'paid', price: 7 })).status).toBe(204)
        const res = await edit(id, { title: 'Renamed' })
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('EPISODE_LOCKED')
        expect((await edit(id, { publishAt: futureIso() })).status).toBe(409)
        const [row] = await rowOf('SELECT title, price, status FROM episode WHERE id = $1', [id])
        expect(row).toMatchObject({ price: 7, status })
        expect(row!.title).not.toBe('Renamed')
      }
    })

    it('accepts the unchanged title and date of a published episode in the same request', async () => {
      const id = await fx.createEpisode({
        comicId,
        number: 1,
        status: 'published',
        price: 10,
        publishAt: '2020-01-01T00:00:00Z',
      })
      const detail = await me.get(`/api/author/episodes/${id}`)
      const res = await edit(id, { title: detail.body.title, publishAt: detail.body.publishAt, price: 12 })
      expect(res.status).toBe(204)
    })

    it('does not change an episode on moderation or a rejected one', async () => {
      for (const status of ['on_moderation', 'rejected'] as const) {
        const id = await fx.createEpisode({ comicId, number: status === 'rejected' ? 2 : 1, status, price: 10 })
        const res = await edit(id, { price: 11 })
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('EPISODE_LOCKED')
      }
    })

    it('allows editing after a return', async () => {
      const id = await fx.createEpisode({ comicId, number: 1, status: 'returned', price: 10 })
      expect((await edit(id, { title: 'Fixed' })).status).toBe(204)
    })

    it("hides other authors' episodes", async () => {
      const otherComic = await fx.createComic({ ownerId: await fx.createAuthor(), status: 'draft' })
      const id = await fx.createEpisode({ comicId: otherComic, number: 1, status: 'draft' })
      expect((await edit(id, { title: 'Mine now' })).status).toBe(404)
      expect((await me.get(`/api/author/episodes/${id}`)).status).toBe(404)
      expect((await me.delete(`/api/author/episodes/${id}`)).status).toBe(404)
      expect((await me.post(`/api/author/episodes/${id}/submit`)).status).toBe(404)
    })
  })
})

describe('submitting for moderation', () => {
  const submit = (id: number) => me.post(`/api/author/episodes/${id}/submit`)

  it('moves a complete episode to moderation and locks it', async () => {
    const { comicId, episodeId } = await readyEpisode()
    const res = await submit(episodeId)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'on_moderation' })
    expect(await rowOf('SELECT status FROM episode WHERE id = $1', [episodeId])).toEqual([{ status: 'on_moderation' }])
    const detail = await me.get(`/api/author/episodes/${episodeId}`)
    expect(detail.body.editMode).toBe('read_only')
    expect((await me.get(`/api/author/comics/${comicId}`)).body.editable).toBe(false)
  })

  it('lists what is missing', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft', genres: [], coverKey: null, synopsis: '' })
    const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 0, previewKey: null })
    const detail = await me.get(`/api/author/episodes/${episodeId}`)
    expect(detail.body.submitIssues).toHaveLength(6)

    const res = await submit(episodeId)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EPISODE_INCOMPLETE')
    expect(await rowOf('SELECT status FROM episode WHERE id = $1', [episodeId])).toEqual([{ status: 'draft' }])
  })

  it('needs an annotation: it may be empty in a draft, not at submission', async () => {
    const { comicId, episodeId } = await readyEpisode()
    await pool.query("UPDATE comic SET synopsis = '  ' WHERE id = $1", [comicId])
    const res = await submit(episodeId)
    expect(res.status).toBe(409)
    expect(res.body.error.message.toLowerCase()).toContain('анотацію')
    await pool.query("UPDATE comic SET synopsis = 'Now there is one' WHERE id = $1", [comicId])
    expect((await submit(episodeId)).status).toBe(200)
  })

  it('answers a second click the same way and changes nothing', async () => {
    const { episodeId } = await readyEpisode()
    expect((await submit(episodeId)).status).toBe(200)
    expect((await submit(episodeId)).status).toBe(200)
    expect(logLines.filter((line) => line.includes('episode_submitted'))).toHaveLength(1)
  })

  it('survives parallel clicks', async () => {
    const { episodeId } = await readyEpisode()
    const answers = await Promise.all([submit(episodeId), submit(episodeId), submit(episodeId)])
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200])
    expect(logLines.filter((line) => line.includes('episode_submitted'))).toHaveLength(1)
  })

  it('never takes a rejected episode again, and accepts a returned one', async () => {
    const { episodeId } = await readyEpisode()
    await pool.query("UPDATE episode SET status = 'rejected' WHERE id = $1", [episodeId])
    const rejected = await submit(episodeId)
    expect(rejected.status).toBe(409)
    expect(rejected.body.error.code).toBe('EPISODE_REJECTED')

    await pool.query("UPDATE episode SET status = 'returned' WHERE id = $1", [episodeId])
    expect((await submit(episodeId)).status).toBe(200)
  })

  it('refuses an episode that already passed moderation', async () => {
    const { episodeId } = await readyEpisode()
    await pool.query("UPDATE episode SET status = 'approved' WHERE id = $1", [episodeId])
    expect((await submit(episodeId)).status).toBe(409)
  })
})

describe('deleting', () => {
  const putObject = (key: string) => storage.objects.set(key, { body: new Uint8Array([1]), contentType: 'image/png' })

  it('removes a draft episode with its objects', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const id = await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 2 })
    const keys = (await rowOf('SELECT storage_key FROM episode_page WHERE episode_id = $1', [id])).map((r) => r.storage_key)
    for (const key of [...keys, `previews/${comicId}/1`]) putObject(key)

    const res = await me.delete(`/api/author/episodes/${id}`)
    expect(res.body).toEqual({ result: 'deleted' })
    expect(await rowOf('SELECT 1 FROM episode WHERE id = $1', [id])).toHaveLength(0)
    expect(storage.keys()).toEqual([])
  })

  it('keeps the objects another episode still uses (the dev seed shares them)', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const shared = await fx.createEpisode({ comicId, number: 1, status: 'published', pages: 0 })
    const doomed = await fx.createEpisode({ comicId, number: 2, status: 'draft', pages: 0 })
    for (const id of [shared, doomed]) {
      await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/shared/1')", [id])
    }
    putObject('pages/shared/1')

    await me.delete(`/api/author/episodes/${doomed}`)
    expect(storage.keys()).toEqual(['pages/shared/1'])
  })

  it('hides an episode that somebody bought', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'published' })
    const id = await fx.createEpisode({ comicId, number: 1, status: 'published', price: 10 })
    const buyer = await fx.createBuyer(50)
    await fx.purchase(buyer, id)
    putObject(`pages/${id}/1`)

    const list = await me.get('/api/author/comics')
    expect(list.body.comics[0].episodes[0].willHide).toBe(true)
    const res = await me.delete(`/api/author/episodes/${id}`)
    expect(res.body).toEqual({ result: 'hidden' })
    expect(await rowOf('SELECT is_hidden FROM episode WHERE id = $1', [id])).toEqual([{ is_hidden: true }])
    expect(storage.keys()).toEqual([`pages/${id}/1`])
    // A hidden episode is gone for the author and still readable for the buyer.
    expect((await me.get(`/api/author/episodes/${id}`)).status).toBe(404)
    const read = await request(app).get(`/api/comics/${comicId}/episodes/1`).set('Authorization', fx.bearer(buyer))
    expect(read.status).toBe(200)
  })

  it('hides an episode and a project on which a moderator has ruled', async () => {
    const { comicId, episodeId } = await readyEpisode()
    await pool.query(
      `INSERT INTO moderation_audit (comic_id, episode_id, moderator_id, action, comment)
       VALUES ($1, $2, $3, 'returned', 'Fix the lettering')`,
      [comicId, episodeId, await fx.moderatorId()],
    )
    expect((await me.delete(`/api/author/episodes/${episodeId}`)).body).toEqual({ result: 'hidden' })
    expect((await me.delete(`/api/author/comics/${comicId}`)).body).toEqual({ result: 'hidden' })
    expect(await rowOf('SELECT is_hidden FROM comic WHERE id = $1', [comicId])).toEqual([{ is_hidden: true }])
    expect((await me.get('/api/author/comics')).body.comics).toEqual([])
  })

  it('deletes a project with everything in it when nothing happened to it', async () => {
    const created = await postComic(app, { authorization: fx.bearer(authorId) })
    const episode = await me.post(`/api/author/comics/${created.body.id}/episodes`).send({ title: 'One', accessType: 'free' })
    await me.post(`/api/author/episodes/${episode.body.id}/pages`).attach('image', png(), 'p.png')
    expect(storage.keys()).toHaveLength(2)

    const res = await me.delete(`/api/author/comics/${created.body.id}`)
    expect(res.body).toEqual({ result: 'deleted' })
    expect(await rowOf('SELECT 1 FROM comic')).toHaveLength(0)
    expect(storage.keys()).toEqual([])
  })

  it('marks a project that will only be hidden', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'published' })
    const id = await fx.createEpisode({ comicId, number: 1, status: 'published', price: 5 })
    await fx.purchase(await fx.createBuyer(10), id)
    expect((await me.get('/api/author/comics')).body.comics[0].willHide).toBe(true)
  })
})

describe('rate limits', () => {
  it('limit writes and uploads per user', async () => {
    const limited = createTestApp(pool, {
      storage,
      rateLimits: { ...NO_RATE_LIMITS, write: { windowMs: 60_000, limit: 2 }, upload: { windowMs: 60_000, limit: 2 } },
    }).app
    const mine = auth(limited, fx.bearer(authorId))
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })

    const writes = []
    for (let i = 0; i < 3; i += 1) writes.push((await mine.post(`/api/author/comics/${comicId}/episodes`).send({ title: 'A', accessType: 'free' })).status)
    expect(writes).toEqual([201, 201, 429])

    const uploads = []
    for (let i = 0; i < 3; i += 1) uploads.push((await postComic(limited, { authorization: fx.bearer(authorId) })).status)
    expect(uploads).toEqual([201, 201, 429])

    // Another author is not affected by the first one's limit.
    const other = await fx.createAuthor()
    expect((await postComic(limited, { authorization: fx.bearer(other) })).status).toBe(201)
  })
})

describe('the public catalog and the author', () => {
  it('does not show a draft project, and a moderator gets no special reading access', async () => {
    const { comicId } = await readyEpisode()
    expect((await request(app).get(`/api/comics/${comicId}`)).status).toBe(404)
    const moderator = fx.bearer(await fx.moderatorId(), 'moderator')
    expect((await request(app).get(`/api/comics/${comicId}`).set('Authorization', moderator)).status).toBe(404)
    expect((await request(app).get(`/api/comics/${comicId}/episodes/1`).set('Authorization', moderator)).status).toBe(404)
  })
})
