// Client-side navigation only: the server checks every request itself.
import { Navigate, Outlet, useLocation } from 'react-router'
import { getRedirectPath } from '../features/auth/redirect.ts'
import { useAuth } from '../features/auth/useAuth.ts'

/** Pages for guests. After a login or registration this also performs the redirect. */
export function GuestOnly() {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'loading') return null
  return status === 'authenticated' ? <Navigate to={getRedirectPath(location.state)} replace /> : <Outlet />
}

export function RequireAuth() {
  const { status } = useAuth()
  const { pathname, search, hash } = useLocation()

  if (status === 'loading') return null
  return status === 'authenticated' ? (
    <Outlet />
  ) : (
    <Navigate to="/login" replace state={{ from: `${pathname}${search}${hash}` }} />
  )
}
