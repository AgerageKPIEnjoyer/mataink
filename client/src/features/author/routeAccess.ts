// Who may open which page. Only navigation: the server checks every request again.
import type { AuthState } from '../auth/authContext.ts'

export type RouteRequirement = 'signed-in' | 'reader' | 'author' | 'moderator'

export type RouteDecision = { kind: 'wait' } | { kind: 'allow' } | { kind: 'login' } | { kind: 'home' }

export function decideRoute(auth: AuthState, requirement: RouteRequirement): RouteDecision {
  if (auth.status === 'loading') return { kind: 'wait' }
  if (auth.status === 'guest') return { kind: 'login' }
  const { role, isAuthor } = auth.user
  switch (requirement) {
    case 'signed-in':
      return { kind: 'allow' }
    case 'reader':
      return role === 'reader' ? { kind: 'allow' } : { kind: 'home' }
    // An author is a reader with a profile; a moderator can never be one (ТЗ 4.1.2-23).
    case 'author':
      return role === 'reader' && isAuthor ? { kind: 'allow' } : { kind: 'home' }
    case 'moderator':
      return role === 'moderator' ? { kind: 'allow' } : { kind: 'home' }
  }
}
