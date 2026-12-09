// Where a moderator may be on screen. Only navigation: the server decides what a moderator may do (ТЗ 4.1.2-23), and
// every other role is left exactly as it was.
import type { AuthState } from '../auth/authContext.ts'
import { NOTIFICATIONS_HOME } from '../notifications/paths.ts'
import { PROFILE_HOME } from '../profile/paths.ts'
import { MODERATION_HOME } from './moderation.ts'

/** The moderator's own sections; a page inside one of them (the queue, an inspection, the settings) is allowed too. */
const MODERATOR_SECTIONS = [MODERATION_HOME, PROFILE_HOME, NOTIFICATIONS_HOME] as const

/** The path of an address without its query and fragment, in lower case (the router does not tell «/Profile» from «/profile»). */
const pathOf = (address: string): string => (address.split(/[?#]/)[0] ?? '').toLowerCase()

/** True for the moderation section, the profile with its settings, and the notifications. */
export function isModeratorPath(address: string): boolean {
  const path = pathOf(address)
  return MODERATOR_SECTIONS.some((section) => path === section || path.startsWith(`${section}/`))
}

/** The login and registration pages decide for themselves (GuestOnly sends a signed-in user on, see pathAfterLogin). */
const GUEST_PAGES = ['/login', '/register']

/**
 * Where to send the signed-in user who opened this address, or null to leave them there. Only a moderator is ever
 * sent, and only away from a page that is not theirs: the catalog, search, a comic, the reader, the library, the
 * author cabinet, the site root.
 */
export function moderatorRedirect(auth: AuthState, address: string): string | null {
  if (auth.status !== 'authenticated' || auth.user.role !== 'moderator') return null
  if (GUEST_PAGES.includes(pathOf(address))) return null
  return isModeratorPath(address) ? null : MODERATION_HOME
}

/**
 * Where to go right after a login or registration. `saved` is the page the user wanted before the login (already
 * checked to be an address inside this application). A moderator goes to the queue, unless the saved page is in a
 * section of theirs.
 */
export function pathAfterLogin(role: 'reader' | 'moderator', saved: string): string {
  if (role !== 'moderator') return saved
  return isModeratorPath(saved) ? saved : MODERATION_HOME
}
