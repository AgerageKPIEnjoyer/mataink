import type { AuthResponse, LoginRequest, RegisterRequest, UserDto } from '@mataink/shared'
import { request, withAuthLock } from './http.ts'
import { setAccessToken } from './tokenStore.ts'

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
