// Client-side navigation only: the server checks every request itself.
import { Navigate, Outlet, useLocation } from 'react-router'
import { getRedirectPath } from '../features/auth/redirect.ts'
import { useAuth } from '../features/auth/useAuth.ts'
import { decideRoute } from '../features/author/routeAccess.ts'
import type { RouteRequirement } from '../features/author/routeAccess.ts'
import { moderatorRedirect, pathAfterLogin } from '../features/moderation/moderatorRoutes.ts'

/** Pages for guests. After a login or registration this also performs the redirect. */
export function GuestOnly() {
  const auth = useAuth()
  const location = useLocation()

  if (auth.status === 'loading') return null
  if (auth.status !== 'authenticated') return <Outlet />
  // A moderator goes to the queue, or back to a page of their own sections (not to the catalog they came from).
  return <Navigate to={pathAfterLogin(auth.user.role, getRedirectPath(location.state))} replace />
}

/**
 * A moderator works in the moderation section (and the profile, settings and notifications) only: any other page is
 * replaced by the queue. Navigation only, the server checks every request. Everyone else passes through unchanged.
 */
export function ModeratorBoundary() {
  const auth = useAuth()
  const { pathname, search, hash } = useLocation()
  const target = moderatorRedirect(auth, `${pathname}${search}${hash}`)
  return target ? <Navigate to={target} replace /> : <Outlet />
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
