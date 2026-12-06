// Picture uploads of the author cabinet: previews, pages, and what the server refuses to store.
import { readdir } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Express } from 'express'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { auth } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import type { FakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { jpeg, png, webp } from './images.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let storage: FakeStorage
let authorId: number
let me: AuthedApi
let comicId: number
let episodeId: number
let tmp: string

beforeEach(async () => {
  await fx.reset()
  tmp = await mkdtemp(join(tmpdir(), 'mataink-test-'))
  storage = createFakeStorage()
  app = createTestApp(pool, { storage, uploadTmpDir: tmp }).app
  authorId = await fx.createAuthor()
  me = auth(app, fx.bearer(authorId))
  comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
  episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 0, previewKey: null })
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

const pageKeys = async (id = episodeId): Promise<string[]> =>
  (await pool.query<{ storage_key: string }>('SELECT storage_key FROM episode_page WHERE episode_id = $1 ORDER BY page_number', [id])).rows.map(
    (row) => row.storage_key,
  )

const pageNumbers = async (id = episodeId): Promise<number[]> =>
  (await pool.query<{ page_number: number }>('SELECT page_number FROM episode_page WHERE episode_id = $1 ORDER BY page_number', [id])).rows.map(
    (row) => row.page_number,
  )

const addPage = (bytes: Buffer, filename = 'page.png', id = episodeId) =>
  me.post(`/api/author/episodes/${id}/pages`).attach('image', bytes, filename)

const setPreview = (bytes: Buffer, filename = 'preview.png', id = episodeId) =>
  me.put(`/api/author/episodes/${id}/preview`).attach('preview', bytes, filename)

describe('PUT /api/author/episodes/:id/preview', () => {
  it('stores the preview and replaces the old object', async () => {
    expect((await setPreview(png(400, 300))).status).toBe(204)
    const [first] = (await pool.query<{ preview_url: string }>('SELECT preview_url FROM episode WHERE id = $1', [episodeId])).rows
    expect(storage.keys()).toEqual([first!.preview_url])
    expect(first!.preview_url).toMatch(/^previews\/[0-9a-f-]{36}$/)

    expect((await setPreview(jpeg(400, 300), 'again.jpg')).status).toBe(204)
    const [second] = (await pool.query<{ preview_url: string }>('SELECT preview_url FROM episode WHERE id = $1', [episodeId])).rows
    expect(second!.preview_url).not.toBe(first!.preview_url)
    expect(storage.keys()).toEqual([second!.preview_url])
  })

  it('refuses a text file, a huge file and a too wide picture', async () => {
    expect((await setPreview(Buffer.from('hello'), 'preview.png')).status).toBe(415)
    expect((await setPreview(png(400, 300, 5 * 1024 * 1024 + 1))).status).toBe(413)
    expect((await setPreview(png(2401, 300))).status).toBe(400)
    expect(storage.keys()).toEqual([])
  })
})

describe('POST /api/author/episodes/:id/pages', () => {
  it('appends pages in order and stores each with its real type', async () => {
    const first = await addPage(png(100, 200))
    const second = await addPage(jpeg(100, 200), 'second.png') // the name lies, the content decides
    const third = await addPage(webp(100, 200), 'third.webp')
    expect([first.status, second.status, third.status]).toEqual([201, 201, 201])
    expect([first.body.page.pageNumber, second.body.page.pageNumber, third.body.pageCount]).toEqual([1, 2, 3])
    expect(first.body.page.url).toMatch(/^https?:\/\//)

    const keys = await pageKeys()
    expect(keys.map((key) => storage.objects.get(key)?.contentType)).toEqual(['image/png', 'image/jpeg', 'image/webp'])
    expect(keys.every((key) => key.startsWith(`pages/${episodeId}/`))).toBe(true)
  })

  it.each([
    ['a text file', Buffer.from('just text'), 'page.png'],
    ['a script renamed to .png', Buffer.from('<?php system($_GET[0]); ?>'), 'page.png'],
    ['a Windows executable renamed to .jpg', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]), 'page.jpg'],
    ['a ZIP renamed to .png', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]), 'page.png'],
    ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'page.svg'],
  ])('refuses %s', async (_name, bytes, filename) => {
    const res = await addPage(bytes, filename)
    expect(res.status).toBe(415)
    expect(storage.keys()).toEqual([])
    expect(await pageKeys()).toEqual([])
  })

  it('refuses a damaged header, a file over 10 MB and a picture wider than 2400 px', async () => {
    expect((await addPage(png().subarray(0, 12))).status).toBe(400)
    expect((await addPage(png(100, 100, 10 * 1024 * 1024 + 1))).status).toBe(413)
    expect((await addPage(png(2401, 100))).status).toBe(400)
    expect((await addPage(png(2400, 100))).status).toBe(201)
    expect((await addPage(jpeg(3000, 100, 6))).status).toBe(201) // turned by EXIF: it is 100 px wide
    expect((await addPage(jpeg(100, 3000, 6))).status).toBe(400) // ... and this one is 3000 px wide
  })

  it('accepts exactly 200 pages and refuses the 201st', async () => {
    const full = await fx.createEpisode({ comicId, number: 2, status: 'draft', pages: 199, previewKey: null })
    const last = await addPage(png(), 'p.png', full)
    expect(last.status).toBe(201)
    expect(last.body.pageCount).toBe(200)

    const before = storage.putCalls
    const over = await addPage(png(), 'p.png', full)
    expect(over.status).toBe(409)
    expect(over.body.error.code).toBe('PAGE_LIMIT')
    expect(storage.putCalls).toBe(before)
    expect(await pageNumbers(full)).toHaveLength(200)
  })

  it('numbers parallel uploads without gaps or duplicates', async () => {
    const answers = await Promise.all(Array.from({ length: 8 }, () => addPage(png())))
    expect(answers.map((res) => res.status)).toEqual(Array(8).fill(201))
    expect(await pageNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(storage.keys()).toHaveLength(8)
  })

  it('stops at the limit when parallel uploads race for the last places', async () => {
    const nearlyFull = await fx.createEpisode({ comicId, number: 2, status: 'draft', pages: 198, previewKey: null })
    const answers = await Promise.all(Array.from({ length: 5 }, () => addPage(png(), 'p.png', nearlyFull)))
    expect(answers.filter((res) => res.status === 201)).toHaveLength(2)
    expect(answers.filter((res) => res.status === 409)).toHaveLength(3)
    expect(await pageNumbers(nearlyFull)).toHaveLength(200)
    // The three refused uploads left nothing behind: 198 fixture rows point to objects that were never stored.
    expect(storage.keys()).toHaveLength(2)
  })

  it('leaves no object and no row when the storage fails', async () => {
    storage.failAllPuts()
    const res = await addPage(png())
    expect(res.status).toBe(500)
    expect(res.body.error.code).toBe('INTERNAL_ERROR')
    expect(await pageKeys()).toEqual([])
    storage.clearFailures()
    expect((await addPage(png())).status).toBe(201)
  })

  it('refuses a bad request shape', async () => {
    const url = `/api/author/episodes/${episodeId}/pages`
    expect((await me.post(url).send({ any: 'json' })).status).toBe(415)
    expect((await me.post(url).field('note', 'hi').attach('image', png(), 'p.png')).status).toBe(400)
    expect((await me.post(url).attach('image', png(), 'a.png').attach('image', png(), 'b.png')).status).toBe(400)
    expect((await me.post(url).attach('photo', png(), 'a.png')).status).toBe(400)
    expect((await me.post(url).field('image', 'not a file')).status).toBe(400)
    expect(storage.keys()).toEqual([])
  })

  it('checks the episode before it reads the file', async () => {
    const locked = await fx.createEpisode({ comicId, number: 2, status: 'on_moderation', pages: 1, previewKey: null })
    const other = await fx.createEpisode({
      comicId: await fx.createComic({ ownerId: await fx.createAuthor(), status: 'draft' }),
      number: 1,
      status: 'draft',
      pages: 0,
    })
    const rejected = await fx.createEpisode({ comicId, number: 3, status: 'rejected', pages: 0, previewKey: null })
    const published = await fx.createEpisode({ comicId, number: 4, status: 'published', pages: 1, previewKey: null })

    expect((await addPage(png(), 'p.png', locked)).status).toBe(409)
    expect((await addPage(png(), 'p.png', rejected)).status).toBe(409)
    const edit = await addPage(png(), 'p.png', published)
    expect(edit.status).toBe(409)
    expect(edit.body.error.code).toBe('EPISODE_LOCKED')
    expect((await addPage(png(), 'p.png', other)).status).toBe(404)
    expect((await setPreview(png(), 'p.png', locked)).status).toBe(409)
    expect(storage.putCalls).toBe(0)
  })
})

describe('deleting pages', () => {
  it('removes one page, renumbers the rest and deletes its object', async () => {
    const ids: number[] = []
    for (let i = 0; i < 4; i += 1) ids.push((await addPage(png(100 + i, 100))).body.page.id)
    const keys = await pageKeys()

    const res = await me.delete(`/api/author/episodes/${episodeId}/pages/${ids[1]}`)
    expect(res.status).toBe(204)
    expect(await pageNumbers()).toEqual([1, 2, 3])
    expect(await pageKeys()).toEqual([keys[0], keys[2], keys[3]])
    expect(storage.keys()).toEqual([keys[0], keys[2], keys[3]].sort())
  })

  it('answers 404 for a page of another episode', async () => {
    const page = (await addPage(png())).body.page.id
    const second = await fx.createEpisode({ comicId, number: 2, status: 'draft', pages: 0 })
    expect((await me.delete(`/api/author/episodes/${second}/pages/${page}`)).status).toBe(404)
    expect(await pageNumbers()).toEqual([1])
  })

  it('removes all pages', async () => {
    await addPage(png())
    await addPage(png())
    expect((await me.delete(`/api/author/episodes/${episodeId}/pages`)).status).toBe(204)
    expect(await pageNumbers()).toEqual([])
    expect(storage.keys()).toEqual([])
  })

  it('does not touch an episode on moderation', async () => {
    await addPage(png())
    await pool.query("UPDATE episode SET status = 'on_moderation' WHERE id = $1", [episodeId])
    const [{ id }] = (await pool.query<{ id: number }>('SELECT id FROM episode_page WHERE episode_id = $1', [episodeId])).rows as [{ id: number }]
    expect((await me.delete(`/api/author/episodes/${episodeId}/pages/${id}`)).status).toBe(409)
    expect((await me.delete(`/api/author/episodes/${episodeId}/pages`)).status).toBe(409)
    expect(await pageNumbers()).toEqual([1])
  })

  it('keeps the object while another episode still points to it', async () => {
    await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/shared/1')", [episodeId])
    const other = await fx.createEpisode({ comicId, number: 2, status: 'published', pages: 0 })
    await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/shared/1')", [other])
    storage.objects.set('pages/shared/1', { body: new Uint8Array([1]), contentType: 'image/png' })

    expect((await me.delete(`/api/author/episodes/${episodeId}/pages`)).status).toBe(204)
    expect(storage.keys()).toEqual(['pages/shared/1'])
  })

  it('still answers when the storage cannot delete the object', async () => {
    const page = (await addPage(png())).body.page.id
    storage.failNextDelete()
    expect((await me.delete(`/api/author/episodes/${episodeId}/pages/${page}`)).status).toBe(204)
    expect(await pageNumbers()).toEqual([])
  })
})

describe('the temporary directory', () => {
  it('is empty after every upload', async () => {
    await addPage(png())
    await setPreview(png())
    await addPage(Buffer.from('not an image'))
    expect(await readdir(tmp)).toEqual([])
  })
})
