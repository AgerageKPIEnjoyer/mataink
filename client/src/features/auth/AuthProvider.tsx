import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { UserDto } from '@mataink/shared'
import * as authApi from '../../api/authApi.ts'
import { AuthContext } from './authContext.ts'
import type { AuthContextValue, AuthState } from './authContext.ts'
import { withBalance, withUser } from './authState.ts'

const GUEST: AuthState = { status: 'guest' }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    // Later refreshes keep the user data current, and tell when the session has ended.
    const unsubscribe = authApi.subscribeToSession((user) => {
      setState((current) => {
        if (current.status === 'loading') {
          return current
        }
        return user ? { status: 'authenticated', user } : GUEST
      })
    })

    // Silent refresh with the cookie, then the current user. Any failure means a guest.
    // StrictMode runs this effect twice; refreshSession shares one request.
    authApi
      .refreshSession()
      .then(() => authApi.getCurrentUser())
      .then((user) => {
        if (active) setState({ status: 'authenticated', user })
      })
      .catch(() => {
        if (active) setState(GUEST)
      })

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const setBalance = useCallback((balance: number) => setState((current) => withBalance(current, balance)), [])
  const refreshUser = useCallback(async () => {
    const user = await authApi.getCurrentUser()
    setState((current) => withUser(current, user))
  }, [])
  const updateUser = useCallback((user: UserDto) => setState((current) => withUser(current, user)), [])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      setBalance,
      refreshUser,
      updateUser,
      async login(data) {
        const { user } = await authApi.login(data)
        setState({ status: 'authenticated', user })
      },
      async register(data) {
        const { user } = await authApi.register(data)
        setState({ status: 'authenticated', user })
      },
      // If the request fails the cookie is still valid, so the user stays logged in and the caller shows an error.
      async logout() {
        await authApi.logout()
        setState(GUEST)
      },
    }),
    [state, setBalance, refreshUser, updateUser],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
