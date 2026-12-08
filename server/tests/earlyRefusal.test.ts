// A refusal that is decided before the body of an upload has arrived must still reach the client, also when the
// client asked for "Connection: close" (reverse proxies do) and goes on writing. A real server and socket are needed:
// supertest sends too little to show it. For the limits of what is read, see refusalDrain.test.ts.
import { request as httpRequest } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()
const fx = createFixtures(pool)
let server: Server
let authorization: string
let authorId: number

beforeAll(async () => {
  server = createTestApp(pool, { storage: createFakeStorage() }).app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
})

beforeEach(async () => {
  await fx.reset()
  authorId = await fx.createAuthor()
  authorization = fx.bearer(authorId)
})

afterAll(async () => {
  server.close()
  await fx.reset()
  await pool.end()
})

const MB = 1024 * 1024

interface Outcome {
  /** The status of the answer; null when none arrived. */
  status: number | null
  /** The error of the socket; null when the whole body could be sent. */
  failure: string | null
}

/** Sends the whole body whatever the server says meanwhile. */
function upload(path: string, token: string, size: number): Promise<Outcome> {
  const head = Buffer.from('--x\r\nContent-Disposition: form-data; name="image"; filename="p.png"\r\n\r\n')
  const tail = Buffer.from('\r\n--x--\r\n')
  return new Promise((resolve) => {
    const req = httpRequest({
      host: 'localhost',
      port: (server.address() as AddressInfo).port,
      method: 'POST',
      path,
      headers: {
        Connection: 'close',
        Authorization: token,
        'Content-Type': 'multipart/form-data; boundary=x',
        'Content-Length': head.length + size + tail.length,
      },
    })
    let status: number | null = null
    let failure: string | null = null
    req.on('response', (res) => {
      status = res.statusCode ?? 0
      res.resume()
    })
    req.on('error', (error: NodeJS.ErrnoException) => (failure = error.code ?? error.message))
    req.on('close', () => resolve({ status, failure }))

    const chunk = Buffer.alloc(64 * 1024)
    let left = size
    const pump = (): void => {
      while (left > 0) {
        if (req.destroyed) return
        const part = chunk.subarray(0, Math.min(left, chunk.length))
        left -= part.length
        if (!req.write(part)) {
          req.once('drain', pump)
          return
        }
      }
      req.end(tail)
    }
    req.write(head)
    pump()
  })
}

describe('a refusal decided before the upload has arrived', () => {
  // A stranger's 9 MiB are not read: the answer comes first, and then the server closes the connection.
  it('reaches a client with an expired token (401)', async () => {
    expect((await upload('/api/author/episodes/1/pages', 'Bearer expired', 9 * MB)).status).toBe(401)
  })

  it('reaches the author of an episode that cannot take pages (409), and of a missing one (404)', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'on_moderation' })

    const locked = await upload(`/api/author/episodes/${episodeId}/pages`, authorization, 9 * MB)
    const missing = await upload('/api/author/episodes/999999/pages', authorization, 9 * MB)

    expect(locked).toEqual({ status: 409, failure: null })
    expect(missing).toEqual({ status: 404, failure: null })
  })

  it('reaches the sender of a file that is too large (413)', async () => {
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'draft' })

    expect(await upload(`/api/author/episodes/${episodeId}/pages`, authorization, 12 * MB)).toEqual({
      status: 413,
      failure: null,
    })
  })
})
