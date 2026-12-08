// An access token that expires during an upload: the queue, the XHR upload and the token refresh together. Only the
// network is replaced (XMLHttpRequest for the upload, fetch for the refresh).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeToSession } from '../../api/http.ts'
import { getAccessToken, setAccessToken } from '../../api/tokenStore.ts'
import {
  LARGE_UPLOAD_BYTES,
  MIN_TOKEN_SECONDS,
  needsFreshToken,
  UPLOAD_FAILED_MESSAGE,
  uploadForm,
} from '../../api/upload.ts'
import { runUpload } from './runUpload.ts'
import { emptyQueue, isPaused, nextToStart, queueReducer } from './uploadQueue.ts'
import type { QueueAction, QueueState, UploadKind } from './uploadQueue.ts'

interface Reply {
  status: number
  body: unknown
}

const ok: Reply = { status: 201, body: { pageCount: 1 } }
const expired: Reply = { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Потрібно увійти в акаунт' } } }

let sent: FakeXhr[]
/** 'lost': the connection breaks before an answer arrives. */
let answer: (xhr: FakeXhr) => Reply | 'lost'

class FakeXhr {
  method = ''
  url = ''
  headers: Record<string, string> = {}
  body: FormData | null = null
  withCredentials = false
  responseType = ''
  status = 0
  responseText = ''
  upload: { onprogress: ((event: unknown) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  abort() {
    this.onabort?.()
  }
  send(body: FormData) {
    this.body = body
    sent.push(this)
    queueMicrotask(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 })
      const reply = answer(this)
      if (reply === 'lost') {
        this.onerror?.()
        return
      }
      this.status = reply.status
      this.responseText = JSON.stringify(reply.body)
      this.onload?.()
    })
  }
}

let refreshCalls: number
let refresh: () => Response
const refreshed = () => new Response(JSON.stringify({ accessToken: 'fresh', user: { id: 1 } }), { status: 200 })
const sessionOver = () => new Response(JSON.stringify(expired.body), { status: 401 })

beforeEach(() => {
  sent = []
  refreshCalls = 0
  refresh = refreshed
  // The server accepts the new token only.
  answer = (xhr) => (xhr.headers.Authorization === 'Bearer fresh' ? ok : expired)
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  vi.stubGlobal('fetch', async (path: string) => {
    expect(path).toBe('/api/auth/refresh')
    refreshCalls += 1
    return refresh()
  })
  setAccessToken('stale')
})

afterEach(() => {
  vi.unstubAllGlobals()
  setAccessToken(null)
})

/** The queue of the episode form, driven the way the hook drives it: one file at a time until nothing may start. */
function queueOf(names: string[], kind: UploadKind = 'image') {
  const files = names.map((name) => new File([`content of ${name}`], name))
  let state: QueueState = emptyQueue
  const dispatch = (action: QueueAction) => {
    state = queueReducer(state, action)
  }
  dispatch({ type: 'add', files: files.map((file, index) => ({ id: index + 1, name: file.name, size: file.size, kind })) })
  const controller = new AbortController()
  return {
    controller,
    dispatch,
    state: () => state,
    statuses: () => state.items.map((item) => item.status),
    async drain() {
      for (let item = nextToStart(state); item; item = nextToStart(state)) {
        await runUpload({ episodeId: 7, item, file: files[item.id - 1]!, signal: controller.signal }, dispatch)
      }
    },
  }
}

const sentFile = (xhr: FakeXhr, field = 'image') => xhr.body!.get(field) as File
const tokens = () => sent.map((xhr) => xhr.headers.Authorization)

describe('an upload whose access token has expired', () => {
  it('refreshes once, sends the same file again and goes on with the queue', async () => {
    const queue = queueOf(['p1.png', 'p2.png'])
    await queue.drain()

    expect(refreshCalls).toBe(1)
    expect(getAccessToken()).toBe('fresh')
    expect(tokens()).toEqual(['Bearer stale', 'Bearer fresh', 'Bearer fresh'])
    expect(sent.map((xhr) => sentFile(xhr).name)).toEqual(['p1.png', 'p1.png', 'p2.png'])
    expect(await sentFile(sent[1]!).text()).toBe('content of p1.png')
    expect(sent[1]!.body).toBe(sent[0]!.body)
    expect(sent.every((xhr) => xhr.method === 'POST' && xhr.url === '/api/author/episodes/7/pages')).toBe(true)
    expect(queue.statuses()).toEqual(['done', 'done'])
  })

  it('does the same for an archive', async () => {
    const queue = queueOf(['episode.cbz'], 'archive')
    await queue.drain()

    expect(tokens()).toEqual(['Bearer stale', 'Bearer fresh'])
    expect(sentFile(sent[1]!, 'archive').name).toBe('episode.cbz')
    expect(sent[1]!.url).toBe('/api/author/episodes/7/archive')
    expect(queue.statuses()).toEqual(['done'])
  })

  it('pauses the queue when the session is over, and the same file can be retried after a new login', async () => {
    refresh = sessionOver
    const listener = vi.fn()
    const unsubscribe = subscribeToSession(listener)
    const queue = queueOf(['p1.png', 'p2.png'])
    await queue.drain()

    expect(sent).toHaveLength(1)
    expect(listener).toHaveBeenCalledWith(null)
    expect(queue.statuses()).toEqual(['failed', 'waiting'])
    expect(queue.state().items[0]!.error).toBe('Потрібно увійти в акаунт')
    expect(isPaused(queue.state())).toBe(true)

    setAccessToken('fresh')
    queue.dispatch({ type: 'retry', id: 1 })
    await queue.drain()
    expect(sent.map((xhr) => sentFile(xhr).name)).toEqual(['p1.png', 'p1.png', 'p2.png'])
    expect(queue.statuses()).toEqual(['done', 'done'])
    unsubscribe()
  })

  it('does not loop when the new token is refused too', async () => {
    answer = () => expired
    const queue = queueOf(['p1.png'])
    await queue.drain()

    expect(sent).toHaveLength(2)
    expect(refreshCalls).toBe(1)
    expect(queue.statuses()).toEqual(['failed'])
  })

  it('does not send a file again that was cancelled while the token was being refreshed', async () => {
    const queue = queueOf(['p1.png'])
    refresh = () => {
      queue.controller.abort()
      queue.dispatch({ type: 'cancel', id: 1 })
      return refreshed()
    }
    await queue.drain()

    expect(sent).toHaveLength(1)
    expect(queue.statuses()).toEqual(['cancelled'])
  })
})

const MB = 1024 * 1024

/** A token that lives 15 minutes from `issuedAt`, by the clock of the server. */
function jwt({ issuedAt = Math.floor(Date.now() / 1000), lifetime = 900 } = {}): string {
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${part({ alg: 'HS256' })}.${part({ sub: '1', iat: issuedAt, exp: issuedAt + lifetime })}.signature`
}

const upload = (size: number, name = 'episode.cbz') =>
  uploadForm('/api/author/episodes/7/archive', {
    method: 'POST',
    body: (() => {
      const form = new FormData()
      form.append('archive', new File([new Uint8Array(size)], name))
      return form
    })(),
  })

describe('an upload that must not be sent twice', () => {
  // The server accepts every token here: what matters is which one the file is sent with, and how often.
  beforeEach(() => {
    answer = () => ok
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('goes out as it is when it is small and the token has time left', async () => {
    const token = jwt()
    setAccessToken(token)
    await upload(MB)

    expect(refreshCalls).toBe(0)
    expect(tokens()).toEqual([`Bearer ${token}`])
  })

  it('renews the token first for a large file, and sends it once', async () => {
    setAccessToken(jwt())
    await upload(LARGE_UPLOAD_BYTES + 1)

    expect(refreshCalls).toBe(1)
    expect(tokens()).toEqual(['Bearer fresh'])
  })

  it('renews the token first when it has less than two minutes left, for any file', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const token = jwt()
    setAccessToken(token)
    vi.setSystemTime(Date.now() + (900 - MIN_TOKEN_SECONDS - 5) * 1000)
    await upload(MB)
    expect(refreshCalls).toBe(0)

    vi.setSystemTime(Date.now() + 10_000)
    await upload(MB)
    expect(refreshCalls).toBe(1)
    expect(tokens()).toEqual([`Bearer ${token}`, 'Bearer fresh'])
  })

  it('is not misled by a clock that differs from the server', async () => {
    // By this computer's clock the token expired long ago, but it has only just arrived.
    const token = jwt({ issuedAt: Math.floor(Date.now() / 1000) - 3600 })
    setAccessToken(token)
    await upload(MB)

    expect(refreshCalls).toBe(0)
    expect(tokens()).toEqual([`Bearer ${token}`])
  })

  it('sends nothing when the session turns out to be over', async () => {
    refresh = sessionOver
    setAccessToken(jwt())

    await expect(upload(13 * MB)).rejects.toMatchObject({ status: 401 })
    expect(sent).toEqual([])
  })

  // The server does not read a larger body with a bad token, and a browser then shows no answer at all.
  it('renews the token before the next upload when one got no answer', async () => {
    const token = jwt()
    setAccessToken(token)
    answer = () => 'lost'
    await expect(upload(2 * MB)).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: UPLOAD_FAILED_MESSAGE })
    expect(refreshCalls).toBe(0)

    answer = () => ok
    await upload(2 * MB)
    await upload(2 * MB)

    expect(refreshCalls).toBe(1)
    expect(tokens()).toEqual([`Bearer ${token}`, 'Bearer fresh', 'Bearer fresh'])
  })

  it('counts a file of exactly 12 MiB as small', () => {
    expect(needsFreshToken(LARGE_UPLOAD_BYTES, 600)).toBe(false)
    expect(needsFreshToken(LARGE_UPLOAD_BYTES + 1, 600)).toBe(true)
    expect(needsFreshToken(MB, MIN_TOKEN_SECONDS)).toBe(false)
    expect(needsFreshToken(MB, MIN_TOKEN_SECONDS - 1)).toBe(true)
    expect(needsFreshToken(MB, null)).toBe(false)
  })
})
