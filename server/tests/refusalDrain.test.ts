// How much of a refused body is read, and for how long. Raw sockets, so that the test decides what is sent and when.
import { connect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import type { Server } from 'node:http'
import express from 'express'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AppError, unauthorizedError } from '../src/errors.js'
import { createLoggerWithSink } from '../src/logger.js'
import { createErrorHandler } from '../src/middleware/errorHandler.js'
import { DEFAULT_DRAIN_LIMITS } from '../src/middleware/refusal.js'
import type { DrainLimits } from '../src/middleware/refusal.js'
import { createFakeStorage } from './fakeStorage.js'
import { createFixtures } from './fixtures.js'
import { createTestApp, createTestPool, NO_RATE_LIMITS } from './testApp.js'

const KB = 1024
const MB = 1024 * KB
const limits: DrainLimits = { smallBytes: 64 * KB, largeBytes: 8 * MB, idleMs: 300, totalMs: 900, lingerMs: 100 }
// What may have been taken from the network beyond what was read: buffers of the socket and the stream.
const BUFFERED = 512 * KB

/** Bytes the server had read from each connection when it closed. */
const bytesRead: number[] = []

function listen(app: express.Express): Server {
  const server = app.listen(0)
  server.on('connection', (socket: Socket) => socket.once('close', () => bytesRead.push(socket.bytesRead)))
  return server
}

interface Exchange {
  socket: Socket
  /** Everything the server has answered so far. */
  answer(): string
  /** Resolves once the status line and headers are there. */
  answered: Promise<void>
  closed: Promise<void>
  openedAt: number
}

function post(server: Server, path: string, headers: Record<string, string | number>): Exchange {
  const socket = connect((server.address() as AddressInfo).port, 'localhost')
  let received = ''
  let onAnswer: () => void = () => {}
  const answered = new Promise<void>((resolve) => (onAnswer = resolve))
  socket.on('data', (chunk) => {
    received += chunk.toString()
    if (received.includes('\r\n\r\n')) onAnswer()
  })
  // A write after the server has gone is part of these tests.
  socket.on('error', () => {})
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
  const head = Object.entries({ Host: 'localhost', ...headers }).map(([name, value]) => `${name}: ${value}`)
  socket.write(`POST ${path} HTTP/1.1\r\n${head.join('\r\n')}\r\n\r\n`)
  return { socket, answer: () => received, answered, closed, openedAt: Date.now() }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const statusOf = (answer: string) => Number(answer.split(' ')[1])
const serverBytes = async () => {
  await wait(50)
  return bytesRead.at(-1)!
}

describe('reading the body of a refused request', () => {
  let server: Server

  beforeAll(() => {
    const app = express()
    app.post('/anonymous', (_req, _res, next) => next(unauthorizedError()))
    app.post('/signed-in', (req, _res, next) => {
      req.withinUserLimit = true
      next(new AppError(409, 'EPISODE_LOCKED', 'Епізод не можна редагувати'))
    })
    app.use(createErrorHandler(createLoggerWithSink(() => {}), limits))
    server = listen(app)
  })

  beforeEach(() => {
    bytesRead.length = 0
  })

  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })

  it('is capped at 1 MiB for strangers and at 210 MiB for a counted user, 15 s of silence, 120 s in all', () => {
    expect(DEFAULT_DRAIN_LIMITS).toMatchObject({
      smallBytes: 1024 * 1024,
      largeBytes: 220_200_960,
      idleMs: 15_000,
      totalMs: 120_000,
    })
  })

  it('answers a stranger with a body that is announced too large at once, without waiting for any of it', async () => {
    const exchange = post(server, '/anonymous', { 'Content-Length': 50 * MB })
    await exchange.answered

    expect(Date.now() - exchange.openedAt).toBeLessThan(limits.idleMs)
    expect(statusOf(exchange.answer())).toBe(401)
    expect(exchange.answer()).toMatch(/\r\nConnection: close\r\n/i)
    expect(exchange.answer()).toContain('"code":"UNAUTHORIZED"')
    await exchange.closed
    expect(await serverBytes()).toBeLessThan(KB)
  })

  it('stops reading a body of unannounced length once it is over the cap', async () => {
    const exchange = post(server, '/anonymous', { 'Transfer-Encoding': 'chunked' })
    const chunk = Buffer.alloc(32 * KB)
    // 4 MiB are offered; far less than that may be taken.
    for (let sent = 0; sent < 128; sent += 1) {
      exchange.socket.write(`${chunk.length.toString(16)}\r\n`)
      exchange.socket.write(chunk)
      exchange.socket.write('\r\n')
    }
    await exchange.answered
    await exchange.closed

    expect(statusOf(exchange.answer())).toBe(401)
    expect(await serverBytes()).toBeLessThan(limits.smallBytes + BUFFERED)
  })

  it('reads a small body of a stranger to its end and keeps the connection', async () => {
    const exchange = post(server, '/anonymous', { 'Content-Length': 32 * KB })
    exchange.socket.write(Buffer.alloc(32 * KB))
    await exchange.answered

    expect(statusOf(exchange.answer())).toBe(401)
    expect(exchange.answer()).not.toMatch(/\r\nConnection: close\r\n/i)
    exchange.socket.destroy()
  })

  it('reads the whole body of a counted user before it answers', async () => {
    const size = 4 * MB
    const exchange = post(server, '/signed-in', { 'Content-Length': size, Connection: 'close' })
    exchange.socket.write(Buffer.alloc(size / 2))
    await wait(100)
    // Half of the body is still to come, so there is no answer yet.
    expect(exchange.answer()).toBe('')

    exchange.socket.write(Buffer.alloc(size / 2))
    await exchange.closed

    expect(statusOf(exchange.answer())).toBe(409)
    expect(await serverBytes()).toBeGreaterThan(size)
  })

  it('applies the larger cap to a counted user too', async () => {
    const exchange = post(server, '/signed-in', { 'Content-Length': limits.largeBytes + 1 })
    await exchange.answered

    expect(statusOf(exchange.answer())).toBe(409)
    expect(exchange.answer()).toMatch(/\r\nConnection: close\r\n/i)
    await exchange.closed
  })

  it.each(['/anonymous', '/signed-in'])('cuts off a sender that falls silent (%s)', async (path) => {
    const exchange = post(server, path, { 'Content-Length': 32 * KB })
    exchange.socket.write(Buffer.alloc(KB))
    await exchange.closed

    const elapsed = Date.now() - exchange.openedAt
    expect(exchange.answer()).toBe('')
    expect(elapsed).toBeGreaterThanOrEqual(limits.idleMs - 20)
    expect(elapsed).toBeLessThan(limits.totalMs)
  })

  it('cuts off a sender that is never silent for long but takes too long altogether', async () => {
    const exchange = post(server, '/signed-in', { 'Content-Length': 32 * KB })
    const trickle = setInterval(() => exchange.socket.write('x'), limits.idleMs / 6)
    await exchange.closed
    clearInterval(trickle)

    const elapsed = Date.now() - exchange.openedAt
    expect(exchange.answer()).toBe('')
    expect(elapsed).toBeGreaterThanOrEqual(limits.totalMs - 20)
    expect(elapsed).toBeLessThan(limits.totalMs * 3)
  })
})

describe('the application', () => {
  const pool = createTestPool()
  const fx = createFixtures(pool)
  let server: Server

  beforeAll(async () => {
    await fx.reset()
    const rateLimits = { ...NO_RATE_LIMITS, upload: { windowMs: 60_000, limit: 1 } }
    server = listen(createTestApp(pool, { storage: createFakeStorage(), rateLimits }).app)
  })

  afterAll(async () => {
    server.closeAllConnections()
    server.close()
    await fx.reset()
    await pool.end()
  })

  /** Announces a body and sends none of it: only an answer that does not wait for the body can arrive. */
  async function refusedAtOnce(path: string, headers: Record<string, string | number>): Promise<number> {
    const exchange = post(server, path, headers)
    await exchange.answered
    exchange.socket.destroy()
    return statusOf(exchange.answer())
  }

  const json = { 'Content-Type': 'application/json' }
  const multipart = { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': 50 * MB }

  it('refuses an oversized upload without a login at once', async () => {
    expect(await refusedAtOnce('/api/author/episodes/1/pages', multipart)).toBe(401)
  })

  // The body parsers would read such a body to its end before reporting anything.
  it.each([
    ['/api/auth/login', json],
    ['/api/payments/webhook', json],
  ])('refuses an oversized body for %s before its parser reads it', async (path, headers) => {
    expect(await refusedAtOnce(path, { ...headers, 'Content-Length': 50 * MB })).toBe(413)
  })

  it('refuses a small-body endpoint a body of unannounced length', async () => {
    const exchange = post(server, '/api/auth/login', { ...json, 'Transfer-Encoding': 'chunked' })
    exchange.socket.write('2\r\n{}\r\n0\r\n\r\n')
    await exchange.answered
    exchange.socket.destroy()

    expect(statusOf(exchange.answer())).toBe(411)
  })

  it('does not read a large body for a user who is over the rate limit', async () => {
    const authorId = await fx.createAuthor()
    const comicId = await fx.createComic({ ownerId: authorId, status: 'draft' })
    const episodeId = await fx.createEpisode({ comicId, number: 1, status: 'on_moderation' })
    const path = `/api/author/episodes/${episodeId}/pages`
    const headers = { ...multipart, Authorization: fx.bearer(authorId) }

    // The first request is within the limit: its 409 waits for the body, which never comes.
    const first = post(server, path, headers)
    await wait(200)
    expect(first.answer()).toBe('')
    first.socket.destroy()

    expect(await refusedAtOnce(path, headers)).toBe(429)
  })

  it('does not read a large body for a signed-in user who fails a check before any limit', async () => {
    const readerId = await fx.createUser()

    expect(await refusedAtOnce('/api/author/episodes/1/pages', { ...multipart, Authorization: fx.bearer(readerId) })).toBe(
      403,
    )
  })
})
