import { useAuth } from './useAuth.ts'

/**
 * For data that looks different for each user (purchased episodes, hidden comics). It must not be requested before
 * the session has been restored, otherwise a signed-in user would be treated as a guest; and it must be requested
 * again when the user changes, so the key goes into the cache key of the request.
 */
export function useSessionKey(): { ready: boolean; key: string; userId: number | null; role: 'reader' | 'moderator' | null } {
  const auth = useAuth()
  if (auth.status === 'authenticated') {
    return { ready: true, key: `user${auth.user.id}`, userId: auth.user.id, role: auth.user.role }
  }
  return { ready: auth.status !== 'loading', key: 'guest', userId: null, role: null }
}
