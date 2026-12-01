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
}

export const AuthContext = createContext<AuthContextValue | null>(null)
