import type { AuthResponse, LoginRequest, PasswordChangeRequest, RegisterRequest, UserDto } from '@mataink/shared'
import { ApiError, refreshSession, request, withAuthLock } from './http.ts'
import { accessTokenSecondsLeft, setAccessToken } from './tokenStore.ts'
import { MIN_TOKEN_SECONDS } from './upload.ts'

export { refreshSession, subscribeToSession } from './http.ts'

const startSession = (path: string, body: unknown): Promise<AuthResponse> =>
  withAuthLock(async () => {
    const session = await request<AuthResponse>(path, { method: 'POST', body, refreshOn401: false })
    setAccessToken(session.accessToken)
    return session
  })

export const register = (data: RegisterRequest) => startSession('/api/auth/register', data)

export const login = (data: LoginRequest) => startSession('/api/auth/login', data)

// Locked, so that a refresh running at the same time cannot set a new cookie after the logout.
export const logout = (): Promise<void> =>
  withAuthLock(async () => {
    await request<void>('/api/auth/logout', { method: 'POST', refreshOn401: false })
    setAccessToken(null)
  })

export const getCurrentUser = () => request<UserDto>('/api/auth/me')

/**
 * The refresh cookie tells the server which session stays, so no refresh may replace it meanwhile: the request holds
 * the same lock. A token that is expired or about to be is renewed outside it, because a refresh waits for that lock.
 */
export async function changePassword(body: PasswordChangeRequest): Promise<void> {
  const left = accessTokenSecondsLeft()
  if (left !== null && left < MIN_TOKEN_SECONDS) {
    await refreshSession()
  }
  const send = () =>
    withAuthLock(() => request<void>('/api/auth/password', { method: 'POST', body, refreshOn401: false }))
  try {
    await send()
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
    await refreshSession()
    await send()
  }
}
