import { createContext, useContext } from 'react'

export interface TopUpOptions {
  /** Coins the user is short of: the smallest package that covers them is preselected. */
  missing?: number
  /** Called after the window was closed. */
  onClose?: () => void
}

export type OpenTopUp = (options?: TopUpOptions) => void

export const TopUpContext = createContext<OpenTopUp | null>(null)

/** Opens the top-up window (screen 4.8) from anywhere in the application. */
export function useOpenTopUp(): OpenTopUp {
  const open = useContext(TopUpContext)
  if (!open) {
    throw new Error('useOpenTopUp must be used inside TopUpProvider')
  }
  return open
}
