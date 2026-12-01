// The refresh behaviour of the fetch wrapper, with a mocked fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, refreshSession, request, subscribeToSession } from './http.ts'
import { getAccessToken, setAccessToken } from './tokenStore.ts'

const user = { id: 1, nickname: 'reader' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const unauthorized = () => json(401, { error: { code: 'UNAUTHORIZED', message: 'Потрібно увійти в акаунт' } })

let refreshCalls: number
let refreshResponse: () => Response
const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
  if (path === '/api/auth/refresh') {
    refreshCalls += 1
    return refreshResponse()
  }
  const authorization = (init.headers as Record<string, string>).Authorization
  return authorization === 'Bearer fresh' ? json(200, user) : unauthorized()
})

beforeEach(() => {
  refreshCalls = 0
  refreshResponse = () => json(200, { accessToken: 'fresh', user })
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  setAccessToken('stale')
})

afterEach(() => vi.unstubAllGlobals())

describe('refreshSession', () => {
  it('shares one request between simultaneous callers', async () => {
    await Promise.all([refreshSession(), refreshSession(), refreshSession()])

    expect(refreshCalls).toBe(1)
    expect(getAccessToken()).toBe('fresh')
  })

  it('sends a new request once the previous one has finished', async () => {
    await refreshSession()
    await refreshSession()

    expect(refreshCalls).toBe(2)
  })
})

describe('request', () => {
  it('refreshes once and retries after a 401, also for parallel requests', async () => {
    const results = await Promise.all([request('/api/auth/me'), request('/api/auth/me')])

    expect(results).toEqual([user, user])
    expect(refreshCalls).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('sends cookies', async () => {
    await request('/api/auth/me')

    expect(fetchMock.mock.calls.every(([, init]) => init.credentials === 'include')).toBe(true)
  })

  it('retries only once', async () => {
    refreshResponse = () => json(200, { accessToken: 'still-rejected', user })

    await expect(request('/api/auth/me')).rejects.toMatchObject({ status: 401 })
    expect(refreshCalls).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('reports the end of the session when the refresh is rejected', async () => {
    refreshResponse = unauthorized
    const listener = vi.fn()
    const unsubscribe = subscribeToSession(listener)

    await expect(request('/api/auth/me')).rejects.toMatchObject({ status: 401 })

    expect(listener).toHaveBeenCalledWith(null)
    expect(getAccessToken()).toBeNull()
    unsubscribe()
  })

  it('keeps the session when the refresh fails for another reason', async () => {
    refreshResponse = () => json(429, { error: { code: 'RATE_LIMITED', message: 'Забагато запитів' } })
    const listener = vi.fn()
    const unsubscribe = subscribeToSession(listener)

    await expect(request('/api/auth/me')).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' })

    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('does not refresh when the 401 is the answer itself, such as a failed login', async () => {
    await expect(request('/api/auth/login', { method: 'POST', body: {}, refreshOn401: false })).rejects.toBeInstanceOf(
      ApiError,
    )
    expect(refreshCalls).toBe(0)
  })

  it('turns a network failure and a non-JSON answer into ApiError', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(request('/api/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' })

    fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
    await expect(request('/api/x')).rejects.toMatchObject({ status: 502, code: 'INTERNAL_ERROR' })
  })
})
