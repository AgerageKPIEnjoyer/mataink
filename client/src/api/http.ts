// fetch wrapper for the REST API: cookies, the access token, typed errors and one retry after a token refresh.
import type { ApiErrorBody, ApiErrorCode, AuthResponse, UserDto } from '@mataink/shared'
import { getAccessToken, setAccessToken } from './tokenStore.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode | 'NETWORK_ERROR'
  readonly fields: Record<string, string> | undefined
  readonly details: Record<string, number> | undefined

  constructor(
    status: number,
    code: ApiError['code'],
    message: string,
    fields?: Record<string, string>,
    details?: Record<string, number>,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields
    this.details = details
  }
}

export const NETWORK_ERROR_MESSAGE = 'Немає зв’язку з сервером. Перевірте підключення та спробуйте ще раз'
export const GENERIC_ERROR_MESSAGE = 'Щось пішло не так. Спробуйте пізніше'

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** JSON for objects; a FormData is sent as it is (a file upload). */
  body?: unknown
  /** False for the endpoints where a 401 does not mean an expired access token. */
  refreshOn401?: boolean
  /**
   * True for public pages that also work without logging in. If the session turns out to be over (the refresh is
   * rejected), the request is repeated once as a guest instead of failing.
   */
  publicPage?: boolean
}

/** Receives the user after a successful refresh, or null when the session has ended. */
type SessionListener = (user: UserDto | null) => void

const sessionListeners = new Set<SessionListener>()

export function subscribeToSession(listener: SessionListener): () => void {
  sessionListeners.add(listener)
  return () => sessionListeners.delete(listener)
}

const notifySession = (user: UserDto | null): void => sessionListeners.forEach((listener) => listener(user))

/** The error of an answer that was not a success. The body is not trusted to be what the API promises. */
export function toApiError(status: number, payload: unknown): ApiError {
  const error = (payload as Partial<ApiErrorBody> | null)?.error
  return new ApiError(
    status,
    error?.code ?? 'INTERNAL_ERROR',
    error?.message ?? GENERIC_ERROR_MESSAGE,
    error?.fields,
    error?.details,
  )
}

async function send<T>(path: string, { method = 'GET', body }: RequestOptions, token: string | null): Promise<T> {
  const headers: Record<string, string> = {}
  const isForm = body instanceof FormData
  // For a form the browser adds the Content-Type itself, with the boundary.
  if (body !== undefined && !isForm) {
    headers['Content-Type'] = 'application/json'
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      credentials: 'include',
    })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE)
  }

  if (response.status === 204) {
    return undefined as T
  }
  // A proxy can answer with HTML or nothing, so the body is not trusted to be JSON.
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw toApiError(response.status, payload)
  }
  if (payload === null) {
    throw new ApiError(response.status, 'INTERNAL_ERROR', GENERIC_ERROR_MESSAGE)
  }
  return payload as T
}

/**
 * Runs requests that change the refresh cookie one at a time, also across browser tabs (Web Locks).
 * Without the Web Locks API only the requests of this tab are shared, through refreshSession.
 */
export function withAuthLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks
  return locks ? locks.request('mataink-auth', task) : task()
}

let pendingRefresh: Promise<AuthResponse> | null = null

/**
 * Single-flight refresh. A refresh token works only once and the server ends every session when it sees one twice,
 * so all callers that need a refresh at the same moment must share one request.
 */
export function refreshSession(): Promise<AuthResponse> {
  pendingRefresh ??= withAuthLock(async () => {
    try {
      const session = await send<AuthResponse>('/api/auth/refresh', { method: 'POST' }, null)
      setAccessToken(session.accessToken)
      notifySession(session.user)
      return session
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAccessToken(null)
        notifySession(null)
      }
      throw error
    }
  }).finally(() => {
    pendingRefresh = null
  })
  return pendingRefresh
}

/**
 * Runs `call` with the access token; when the API answers 401 the token is refreshed (once, shared with the other
 * requests) and the call is repeated. See RequestOptions for refreshOn401 and publicPage.
 */
export async function withTokenRefresh<T>(
  call: (token: string | null) => Promise<T>,
  options: Pick<RequestOptions, 'refreshOn401' | 'publicPage'> = {},
): Promise<T> {
  const token = getAccessToken()
  try {
    return await call(token)
  } catch (error) {
    const expired = error instanceof ApiError && error.status === 401 && (options.refreshOn401 ?? true)
    if (!expired) {
      throw error
    }
    // Another request may have refreshed the token while this one was on its way.
    if (getAccessToken() === token) {
      try {
        await refreshSession()
      } catch (refreshError) {
        // Other failures (network, 429) surface as themselves; they do not mean the session is over.
        if (!(refreshError instanceof ApiError) || refreshError.status !== 401) {
          throw refreshError
        }
        if (options.publicPage) {
          return call(null)
        }
        // An ended session surfaces as the original 401.
        throw error
      }
    }
    return call(getAccessToken())
  }
}

export function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return withTokenRefresh((token) => send<T>(path, options, token), options)
}
