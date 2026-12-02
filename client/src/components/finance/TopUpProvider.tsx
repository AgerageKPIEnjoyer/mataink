import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { TopUpContext } from '../../features/finance/topUpContext.ts'
import type { TopUpOptions } from '../../features/finance/topUpContext.ts'
import { TopUpModal } from './TopUpModal.tsx'

/** Holds the one top-up window of the application. Leaving the page closes it. */
export function TopUpProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [dialog, setDialog] = useState<{ options: TopUpOptions; pathname: string } | null>(null)

  // Adjusted while rendering, so a window of the previous page is never drawn on the next one.
  if (dialog && dialog.pathname !== pathname) setDialog(null)

  const open = useCallback((options: TopUpOptions = {}) => setDialog({ options, pathname }), [pathname])

  const close = () => {
    setDialog(null)
    dialog?.options.onClose?.()
  }

  return (
    <TopUpContext value={open}>
      {children}
      {dialog && <TopUpModal missing={dialog.options.missing} onClose={close} />}
    </TopUpContext>
  )
}
