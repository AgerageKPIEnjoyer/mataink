import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import * as notificationsApi from '../../api/notificationsApi.ts'
import { useAuth } from '../auth/useAuth.ts'
import type { NotificationsValue } from './notificationsContext.ts'
import { watchForNews } from './polling.ts'

/** The unread counter of the signed-in user and the actions that change it. */
export function useNotificationsState(): NotificationsValue {
  const auth = useAuth()
  const userId = auth.status === 'authenticated' ? auth.user.id : null
  const { pathname } = useLocation()
  const [counted, setCounted] = useState<{ userId: number; unreadCount: number } | null>(null)
  const [readIds, setReadIds] = useState<ReadonlySet<number>>(() => new Set())
  // Only the answer to the latest question counts; a slower earlier one is dropped.
  const latest = useRef(0)

  const setUnreadCount = useCallback(
    (unreadCount: number) => {
      latest.current += 1
      if (userId !== null) setCounted({ userId, unreadCount })
    },
    [userId],
  )

  const refresh = useCallback(() => {
    if (userId === null) return
    const asked = (latest.current += 1)
    notificationsApi.getUnreadCount().then(
      ({ unreadCount }) => {
        if (asked === latest.current) setCounted({ userId, unreadCount })
      },
      // The badge keeps its last value; the next occasion asks again.
      () => undefined,
    )
  }, [userId])

  // After signing in and on every change of page.
  useEffect(() => refresh(), [refresh, pathname])

  useEffect(() => {
    if (userId === null) return
    return watchForNews(refresh, { window, document })
  }, [userId, refresh])

  const markRead = useCallback(
    async (id: number) => {
      const { unreadCount } = await notificationsApi.markNotificationRead(id)
      setReadIds((current) => new Set(current).add(id))
      setUnreadCount(unreadCount)
    },
    [setUnreadCount],
  )

  const markAllRead = useCallback(
    async (shownIds: number[]) => {
      const { unreadCount } = await notificationsApi.markAllNotificationsRead()
      setReadIds((current) => new Set([...current, ...shownIds]))
      setUnreadCount(unreadCount)
    },
    [setUnreadCount],
  )

  const unreadCount = counted !== null && counted.userId === userId ? counted.unreadCount : 0

  return useMemo(
    () => ({ unreadCount, readIds, refresh, setUnreadCount, markRead, markAllRead }),
    [unreadCount, readIds, refresh, setUnreadCount, markRead, markAllRead],
  )
}
