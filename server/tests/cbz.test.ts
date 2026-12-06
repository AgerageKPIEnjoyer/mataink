// CBZ upload (ТЗ 4.5.1): ordering, junk, hostile archives, atomic replacement, memory use.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Express } from 'express'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { imageSize } from 'image-size'
import { auth } from './authorApi.js'
import type { AuthedApi } from './authorApi.js'
import { createFakeStorage } from './fakeStorage.js'
import type { FakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { jpeg, png, webp } from './images.js'
import { createTestApp, createTestPool } from './testApp.js'
import { buildZip } from './zipBuilder.js'
import type { ZipEntry } from './zipBuilder.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let app: Express
let storage: FakeStorage
let me: AuthedApi
let authorId: number
let episodeId: number
let tmp: string

beforeEach(async () => {
  await fx.reset()
  tmp = await mkdtemp(join(tmpdir(), 'mataink-test-'))
  storage = createFakeStorage()
  app = createTestApp(pool, { storage, uploadTmpDir: tmp }).app
  authorId = await fx.createAuthor()
  me = auth(app, fx.bearer(authorId))
  const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
  episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft', pages: 0, previewKey: null })
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

afterAll(async () => {
  await fx.reset()
  await pool.end()
})

/** A page whose width tells which one it is. */
const page = (n: number) => png(100 + n, 50)
const entry = (name: string, data: Uint8Array = page(1), extra: Partial<ZipEntry> = {}): ZipEntry => ({ name, data, ...extra })

const upload = (bytes: Buffer, filename = 'episode.cbz', id = episodeId) =>
  me.post(`/api/author/episodes/${id}/archive`).attach('archive', bytes, filename)

const storedKeys = async (id = episodeId): Promise<string[]> =>
  (await pool.query<{ storage_key: string }>('SELECT storage_key FROM episode_page WHERE episode_id = $1 ORDER BY page_number', [id])).rows.map(
    (row) => row.storage_key,
  )

/** The widths of the stored pages, in page order: that is how the tests recognise their pictures. */
async function storedWidths(): Promise<(number | undefined)[]> {
  return (await storedKeys()).map((key) => imageSize(storage.objects.get(key)!.body).width)
}

const expectNothingChanged = async (before: { rows: string[]; objects: string[] }) => {
  expect(await storedKeys()).toEqual(before.rows)
  expect(storage.keys()).toEqual(before.objects)
  expect(await readdir(tmp)).toEqual([])
}

describe('a good archive', () => {
  it('stores the pages in natural order of their names', async () => {
    const res = await upload(
      buildZip([entry('page10.png', page(10)), entry('page2.png', page(2)), entry('page1.png', page(1)), entry('page11.png', page(11))]),
    )
    expect(res.status).toBe(200)
    expect(res.body.pages.map((p: { pageNumber: number }) => p.pageNumber)).toEqual([1, 2, 3, 4])
    expect(await storedWidths()).toEqual([101, 102, 110, 111])
  })

  it('finds the pages in a folder, mixes types, and does not care for the extension of the archive', async () => {
    const res = await upload(
      buildZip([
        entry('Chapter 1/', new Uint8Array()),
        entry('Chapter 1/001.jpg', jpeg(101, 50)),
        entry('Chapter 1/002.webp', webp(102, 50)),
        entry('Chapter 1/003.png', page(3)),
      ]),
      'whatever.bin',
    )
    expect(res.status).toBe(200)
    const types = (await storedKeys()).map((key) => storage.objects.get(key)?.contentType)
    expect(types).toEqual(['image/jpeg', 'image/webp', 'image/png'])
  })

  it('skips what archivers add on their own', async () => {
    const res = await upload(
      buildZip([
        entry('__MACOSX/', new Uint8Array()),
        entry('__MACOSX/._01.png', Buffer.from('apple double')),
        entry('.DS_Store', Buffer.from('x')),
        entry('Thumbs.db', Buffer.from('x')),
        entry('desktop.ini', Buffer.from('x')),
        entry('ComicInfo.xml', Buffer.from('<ComicInfo/>')),
        entry('01.png', page(1)),
      ]),
    )
    expect(res.status).toBe(200)
    expect(await storedWidths()).toEqual([101])
  })

  it('reads stored (not compressed) entries too', async () => {
    const res = await upload(buildZip([entry('1.png', page(1), { method: 'store' }), entry('2.png', page(2), { method: 'store' })]))
    expect(res.status).toBe(200)
  })

  it('replaces all earlier pages and removes their objects', async () => {
    for (const n of [1, 2]) {
      await pool.query('INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, $2, $3)', [episodeId, n, `pages/old/${n}`])
      storage.objects.set(`pages/old/${n}`, { body: page(9), contentType: 'image/png' })
    }
    const res = await upload(buildZip([entry('1.png', page(1)), entry('2.png', page(2)), entry('3.png', page(3))]))
    expect(res.status).toBe(200)
    expect(await storedWidths()).toEqual([101, 102, 103])
    expect(storage.keys()).toHaveLength(3)
    expect(storage.keys().some((key) => key.startsWith('pages/old/'))).toBe(false)
    expect(await readdir(tmp)).toEqual([])
  })

  it('accepts exactly 200 pages', async () => {
    const res = await upload(buildZip(Array.from({ length: 200 }, (_, i) => entry(`${String(i + 1).padStart(3, '0')}.png`, page(1)))))
    expect(res.status).toBe(200)
    expect(res.body.pages).toHaveLength(200)
  })
})

describe('a bad archive changes nothing', () => {
  const rejects = (name: string, build: () => Buffer, status: number, message?: RegExp) =>
    it(name, async () => {
      // The episode already has a page: it must survive.
      await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/old/1')", [episodeId])
      storage.objects.set('pages/old/1', { body: page(9), contentType: 'image/png' })
      const before = { rows: await storedKeys(), objects: storage.keys() }

      const res = await upload(build())
      expect(res.status).toBe(status)
      if (message) expect(res.body.error.message).toMatch(message)
      await expectNothingChanged(before)
    })

  rejects('a nested archive', () => buildZip([entry('1.png', page(1)), entry('inner.cbz', buildZip([entry('a.png', page(2))]))]), 400, /Файл 2/)
  rejects('a Windows executable', () => buildZip([entry('1.png', page(1)), entry('setup.exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]))]), 400, /Файл 2/)
  rejects('an executable disguised as a picture', () => buildZip([entry('1.png', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]))]), 400)
  rejects('a script', () => buildZip([entry('run.sh', Buffer.from('#!/bin/sh\nrm -rf /\n'))]), 400)
  rejects('a ".." path', () => buildZip([entry('../evil.png', page(1))]), 400, /небезпечними/)
  rejects('a deep ".." path', () => buildZip([entry('a/../../evil.png', page(1))]), 400, /небезпечними/)
  rejects('an absolute path', () => buildZip([entry('/etc/evil.png', page(1))]), 400, /небезпечними/)
  rejects('a drive path', () => buildZip([entry('C:\\evil.png', page(1))]), 400)
  rejects('a name with a NUL byte', () => buildZip([entry('a\0.png', page(1))]), 400)
  rejects('a declared size above 1 GB', () => buildZip([entry('1.png', page(1), { declaredSize: 2 * 1024 ** 3 })]), 400, /1 ГБ/)
  rejects('a total declared above 1 GB', () => buildZip(Array.from({ length: 4 }, (_, i) => entry(`${i}.png`, page(1), { declaredSize: 300 * 1024 ** 2 }))), 400, /1 ГБ/)
  rejects('a declared size that is smaller than the real one', () => buildZip([entry('1.png', png(100, 100, 20_000), { declaredSize: 50 })]), 400)
  rejects('a declared size that is bigger than the real one', () => buildZip([entry('1.png', page(1), { declaredSize: 5000 })]), 400)
  rejects('a page over 10 MB', () => buildZip([entry('1.png', page(1)), entry('2.png', png(100, 100, 10 * 1024 * 1024 + 1))]), 400, /Сторінка 2/)
  rejects('a page wider than 2400 px', () => buildZip([entry('1.png', page(1)), entry('2.png', png(2401, 100))]), 400, /Сторінка 2/)
  rejects('201 pages', () => buildZip(Array.from({ length: 201 }, (_, i) => entry(`${i}.png`, page(1)))), 400, /200/)
  rejects('more than 1000 entries', () => buildZip(Array.from({ length: 1001 }, (_, i) => entry(`f${i}.txt`, new Uint8Array()))), 400, /забагато/)
  rejects('an encrypted entry', () => buildZip([entry('1.png', page(1), { encrypted: true })]), 400, /паролем/)
  rejects('an empty archive', () => buildZip([]), 400, /немає зображень/)
  rejects('an archive of junk only', () => buildZip([entry('.DS_Store', Buffer.from('x'))]), 400, /немає зображень/)
  rejects('a truncated archive', () => buildZip([entry('1.png', page(1))]).subarray(0, 60), 400)
  rejects('a RAR (CBR)', () => Buffer.concat([Buffer.from('Rar!\x1a\x07\x01\x00'), Buffer.alloc(100)]), 415, /CBZ/)
  rejects('a picture instead of an archive', () => page(1), 415)
  rejects('a text file', () => Buffer.from('this is not an archive'), 415)
})

describe('storing is atomic', () => {
  it('removes the new objects and keeps the old pages when the storage fails halfway', async () => {
    await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/old/1')", [episodeId])
    storage.objects.set('pages/old/1', { body: page(9), contentType: 'image/png' })
    const before = { rows: await storedKeys(), objects: storage.keys() }

    storage.failPutNumber(3)
    const res = await upload(buildZip(Array.from({ length: 5 }, (_, i) => entry(`${i + 1}.png`, page(i + 1)))))
    expect(res.status).toBe(500)
    await expectNothingChanged(before)
  })

  it('still answers after a failure and accepts the same archive next time', async () => {
    const archive = buildZip([entry('1.png', page(1)), entry('2.png', page(2))])
    storage.failPutNumber(2)
    expect((await upload(archive)).status).toBe(500)
    expect((await upload(archive)).status).toBe(200)
    expect(await storedWidths()).toEqual([101, 102])
    expect(storage.keys()).toHaveLength(2)
  })

  it('leaves the old pages when the episode changes under the upload', async () => {
    await pool.query("INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, 1, 'pages/old/1')", [episodeId])
    storage.objects.set('pages/old/1', { body: page(9), contentType: 'image/png' })
    const before = { rows: await storedKeys(), objects: storage.keys() }
    // The check before the upload sees a draft; the lock sees an episode that has just been submitted.
    const original = storage.putObject.bind(storage)
    storage.putObject = async (...args) => {
      await pool.query("UPDATE episode SET status = 'on_moderation' WHERE id = $1", [episodeId])
      return original(...args)
    }
    const res = await upload(buildZip([entry('1.png', page(1)), entry('2.png', page(2))]))
    expect(res.status).toBe(409)
    await expectNothingChanged(before)
  })

  it('removes the temporary file when the request fails before the body is read', async () => {
    await pool.query("UPDATE episode SET status = 'on_moderation' WHERE id = $1", [episodeId])
    expect((await upload(buildZip([entry('1.png', page(1))]))).status).toBe(409)
    expect(await readdir(tmp)).toEqual([])
  })

  it("is not available for someone else's episode", async () => {
    const other = await fx.createEpisode({
      comicId: await fx.createComic({ ownerId: await fx.createAuthor(), status: 'draft' }),
      number: 1,
      status: 'draft',
      pages: 0,
    })
    expect((await upload(buildZip([entry('1.png', page(1))]), 'a.cbz', other)).status).toBe(404)
    expect(storage.putCalls).toBe(0)
  })
})

describe('the request itself', () => {
  it('refuses a file over 200 MB without storing anything', async () => {
    const huge = Buffer.alloc(200 * 1024 * 1024 + 1024)
    huge.write('PK\x03\x04')
    const res = await upload(huge)
    expect(res.status).toBe(413)
    expect(storage.putCalls).toBe(0)
    expect(await readdir(tmp)).toEqual([])
  }, 60_000)

  it('refuses a request that is not a form, a second file and a wrong field name', async () => {
    const url = `/api/author/episodes/${episodeId}/archive`
    const zip = buildZip([entry('1.png', page(1))])
    expect((await me.post(url).send({ a: 1 })).status).toBe(415)
    expect((await me.post(url).attach('archive', zip, 'a.cbz').attach('archive', zip, 'b.cbz')).status).toBe(400)
    expect((await me.post(url).attach('file', zip, 'a.cbz')).status).toBe(400)
    expect(await readdir(tmp)).toEqual([])
  })
})

describe('memory', () => {
  it('holds one decoded page at a time, however many pages and entries the archive has', async () => {
    // 150 pages of 6 MB would be 900 MB if they were kept; they deflate to a few KB each.
    const pageBytes = 6 * 1024 * 1024
    const big = png(100, 100, pageBytes)
    const entries: ZipEntry[] = []
    for (let i = 1; i <= 150; i += 1) entries.push(entry(`${String(i).padStart(3, '0')}.png`, big))
    // ... and hundreds of small entries on top: junk, folders and files the archive lists without using.
    for (let i = 0; i < 700; i += 1) entries.push(entry(`__MACOSX/junk/${i}.txt`, Buffer.from('x')))
    const archivePath = join(tmp, 'many.cbz')
    await writeFile(archivePath, buildZip(entries))

    // Count what is alive while the pages go to storage, without keeping the pages in the fake.
    let peak = 0
    let stored = 0
    const base = process.memoryUsage().arrayBuffers
    const counting = createFakeStorage()
    counting.putObject = (_key, body) => {
      stored += 1
      peak = Math.max(peak, process.memoryUsage().arrayBuffers - base)
      expect(body.length).toBe(pageBytes)
      return Promise.resolve()
    }
    const { createStorageService } = await import('../src/services/storageService.js')
    const service = createStorageService(counting)
    const result = await service.uploadArchive(archivePath, 'pages/1')

    expect(result).toHaveLength(150)
    expect(stored).toBe(150)
    // All 150 pages together are 900 MB. One page, its copy while joining and the garbage not yet collected stay far below.
    expect(peak).toBeLessThan(300 * 1024 * 1024)
  }, 120_000)
})
