import { createContext, useContext } from 'react'

export interface NotificationsValue {
  unreadCount: number
  /** Ids marked as read since the application was opened, so that every list shows them the same way. */
  readIds: ReadonlySet<number>
  /** Asks for the counter again; for places where something has just happened. Does nothing for a guest. */
  refresh: () => void
  /** Takes over a count that came with another answer. */
  setUnreadCount: (unreadCount: number) => void
  /** Rejects with the reason from the server. */
  markRead: (id: number) => Promise<void>
  /** Marks everything; `shownIds` are the ones on screen, which change their look at once. */
  markAllRead: (shownIds: number[]) => Promise<void>
}

// The default does nothing, so a component that only reports an event also works without the provider.
export const NotificationsContext = createContext<NotificationsValue>({
  unreadCount: 0,
  readIds: new Set(),
  refresh: () => undefined,
  setUnreadCount: () => undefined,
  markRead: async () => undefined,
  markAllRead: async () => undefined,
})

export const useNotifications = (): NotificationsValue => useContext(NotificationsContext)
