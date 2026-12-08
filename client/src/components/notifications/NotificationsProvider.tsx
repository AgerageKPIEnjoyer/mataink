import type { ReactNode } from 'react'
import { NotificationsContext } from '../../features/notifications/notificationsContext.ts'
import { useNotificationsState } from '../../features/notifications/useNotificationsState.ts'

/** One counter for the header, the profile and the list. Must be inside the router and the auth provider. */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const value = useNotificationsState()
  return <NotificationsContext value={value}>{children}</NotificationsContext>
}
