// Changes of the signed-in user that do not come from logging in or out.
import type { UserDto } from '@mataink/shared'
import type { AuthState } from './authContext.ts'

/** A new balance of the signed-in user. Guests (and a session that has ended meanwhile) are left as they are. */
export function withBalance(state: AuthState, balance: number): AuthState {
  if (state.status !== 'authenticated' || state.user.balance === balance) {
    return state
  }
  return { status: 'authenticated', user: { ...state.user, balance } }
}

/** Fresh data of the same user. An answer that arrives after a logout or another login changes nothing. */
export function withUser(state: AuthState, user: UserDto): AuthState {
  return state.status === 'authenticated' && state.user.id === user.id ? { status: 'authenticated', user } : state
}
