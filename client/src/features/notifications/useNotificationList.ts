import { useEffect, useState } from 'react'
import { getNotifications } from '../../api/notificationsApi.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { messageOf } from '../messageOf.ts'
import { useResource } from '../useResource.ts'
import { withRead } from './notifications.ts'
import { useNotifications } from './notificationsContext.ts'

/** One page of the user's notifications, for the bell's menu and for the list page. */
export function useNotificationList(page: number) {
  const session = useSessionKey()
  const { readIds, setUnreadCount, markRead, markAllRead } = useNotifications()
  const resource = useResource(() => getNotifications(page), `notifications:${page}:${session.key}`, session.ready)
  const [actionError, setActionError] = useState<string | null>(null)
  const data = resource.status === 'success' ? resource.data : null

  // The list brings the count with it, so the badge agrees with what is on screen.
  useEffect(() => {
    if (data) setUnreadCount(data.unreadCount)
  }, [data, setUnreadCount])

  const items = data ? withRead(data.items, readIds) : []

  async function run(action: () => Promise<void>) {
    setActionError(null)
    try {
      await action()
    } catch (error) {
      setActionError(messageOf(error))
    }
  }

  return {
    resource,
    items,
    actionError,
    markRead: (id: number) => void run(() => markRead(id)),
    markAllRead: () => void run(() => markAllRead(items.map((item) => item.id))),
  }
}
