import { createContext } from 'react'
import type { LoginRequest, RegisterRequest, UserDto } from '@mataink/shared'

export type AuthState =
  | { status: 'loading' }
  | { status: 'guest' }
  | { status: 'authenticated'; user: UserDto }

export type AuthContextValue = AuthState & {
  login(data: LoginRequest): Promise<void>
  register(data: RegisterRequest): Promise<void>
  logout(): Promise<void>
  /** The new balance, known from the answer of a money operation. */
  setBalance(balance: number): void
  /** Loads the current user again, e.g. after a top-up changed the balance. */
  refreshUser(): Promise<void>
  /** The user as an answer of the profile settings returned it. */
  updateUser(user: UserDto): void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
