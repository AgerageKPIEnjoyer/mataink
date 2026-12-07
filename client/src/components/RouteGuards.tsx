// Client-side navigation only: the server checks every request itself.
import { Navigate, Outlet, useLocation } from 'react-router'
import { getRedirectPath } from '../features/auth/redirect.ts'
import { useAuth } from '../features/auth/useAuth.ts'
import { decideRoute } from '../features/author/routeAccess.ts'
import type { RouteRequirement } from '../features/author/routeAccess.ts'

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

/** Pages of a reader's own data. Use inside RequireAuth; a moderator is not a reader (ТЗ 4.1.2-23). */
export function ReaderOnly() {
  const auth = useAuth()
  return auth.status === 'authenticated' && auth.user.role === 'reader' ? <Outlet /> : <Navigate to="/" replace />
}

/** Pages that need a given kind of account. A guest is sent to the login page and brought back afterwards. */
function RequireAccess({ requirement }: { requirement: RouteRequirement }) {
  const auth = useAuth()
  const { pathname, search, hash } = useLocation()
  const decision = decideRoute(auth, requirement)

  if (decision.kind === 'wait') return null
  if (decision.kind === 'login') return <Navigate to="/login" replace state={{ from: `${pathname}${search}${hash}` }} />
  return decision.kind === 'allow' ? <Outlet /> : <Navigate to="/" replace />
}

/** The author cabinet: a reader with an author profile (ТЗ 4.1.2-11). */
export const RequireAuthor = () => <RequireAccess requirement="author" />

/** The moderator's pages (ТЗ 4.1.5). */
export const RequireModerator = () => <RequireAccess requirement="moderator" />
