// An access token that expires during an upload: the queue, the XHR upload and the token refresh together. Only the
// network is replaced (XMLHttpRequest for the upload, fetch for the refresh).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeToSession } from '../../api/http.ts'
import { getAccessToken, setAccessToken } from '../../api/tokenStore.ts'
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
let answer: (xhr: FakeXhr) => Reply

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
