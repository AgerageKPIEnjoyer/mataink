// The refresh behaviour of the fetch wrapper, with a mocked fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, refreshSession, request, subscribeToSession } from './http.ts'
import { getAccessToken, setAccessToken } from './tokenStore.ts'

const user = { id: 1, nickname: 'reader' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const unauthorized = () => json(401, { error: { code: 'UNAUTHORIZED', message: 'Потрібно увійти в акаунт' } })

let refreshCalls: number
let refreshResponse: () => Response
const defaultFetch = async (path: string, init: RequestInit) => {
  if (path === '/api/auth/refresh') {
    refreshCalls += 1
    return refreshResponse()
  }
  const authorization = (init.headers as Record<string, string>).Authorization
  return authorization === 'Bearer fresh' ? json(200, user) : unauthorized()
}
const fetchMock = vi.fn(defaultFetch)

beforeEach(() => {
  refreshCalls = 0
  refreshResponse = () => json(200, { accessToken: 'fresh', user })
  // Back to the default behaviour: a test may have replaced it.
  fetchMock.mockReset()
  fetchMock.mockImplementation(defaultFetch)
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

  describe('a public page after the session has ended', () => {
    const requestsFor = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path)
    const authorizationOf = (call: unknown[]) => ((call[1] as RequestInit).headers as Record<string, string>).Authorization

    beforeEach(() => {
      refreshResponse = unauthorized
      // A public page answers a guest, and rejects an expired token.
      fetchMock.mockImplementation(async (path: string, init: RequestInit) => {
        if (path === '/api/auth/refresh') {
          refreshCalls += 1
          return refreshResponse()
        }
        return (init.headers as Record<string, string>).Authorization ? unauthorized() : json(200, { guest: true })
      })
    })

    it('is repeated once as a guest, without the token', async () => {
      const result = await request('/api/comics/1', { publicPage: true })

      expect(result).toEqual({ guest: true })
      const calls = requestsFor('/api/comics/1')
      expect(calls).toHaveLength(2)
      expect(authorizationOf(calls[0]!)).toBe('Bearer stale')
      expect(authorizationOf(calls[1]!)).toBeUndefined()
      expect(refreshCalls).toBe(1)
      expect(getAccessToken()).toBeNull()
    })

    it('lets the user interface know that the session is over', async () => {
      const listener = vi.fn()
      const unsubscribe = subscribeToSession(listener)

      await request('/api/comics/1', { publicPage: true })

      expect(listener).toHaveBeenCalledWith(null)
      unsubscribe()
    })

    it('is not done for a page that needs the login', async () => {
      await expect(request('/api/auth/me')).rejects.toMatchObject({ status: 401 })
      expect(requestsFor('/api/auth/me')).toHaveLength(1)
    })

    it('is not done when the refresh failed for another reason', async () => {
      refreshResponse = () => json(503, { error: { code: 'INTERNAL_ERROR', message: 'Недоступно' } })

      await expect(request('/api/comics/1', { publicPage: true })).rejects.toMatchObject({ status: 503 })
      expect(requestsFor('/api/comics/1')).toHaveLength(1)
    })

    it('is not repeated again when the guest request fails', async () => {
      fetchMock.mockImplementation(async (path: string) =>
        path === '/api/auth/refresh' ? unauthorized() : json(500, { error: { code: 'INTERNAL_ERROR', message: 'Помилка' } }),
      )
      fetchMock.mockImplementationOnce(async () => unauthorized())

      await expect(request('/api/comics/1', { publicPage: true })).rejects.toMatchObject({ status: 500 })
      expect(requestsFor('/api/comics/1')).toHaveLength(2)
    })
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
