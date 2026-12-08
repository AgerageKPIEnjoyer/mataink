// What the bell and the list show.
import type { NotificationDto, NotificationType } from '@mataink/shared'
import { formatLongDate } from '../finance/transactions.ts'

/** How many of the latest notifications the bell's menu shows. */
export const BELL_ITEMS = 5

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  moderation: 'Модерація',
  payment: 'Оплата',
  new_episode: 'Новий епізод',
}

/** The text of the counter badge; null when there is no badge. */
export function badgeText(unreadCount: number): string | null {
  if (unreadCount <= 0) return null
  return unreadCount > 9 ? '9+' : String(unreadCount)
}

export const bellLabel = (unreadCount: number): string =>
  unreadCount > 0 ? `Сповіщення, непрочитаних: ${unreadCount}` : 'Сповіщення'

/** «8 грудня 2026, 14:05». The time zone can be fixed (tests); by default it is the reader's own. */
export function formatDateTime(iso: string, timeZone?: string): string {
  const time = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))
  return `${formatLongDate(iso, timeZone)}, ${time}`
}

/** A loaded list with the notifications that were marked as read after it was loaded. */
export const withRead = (items: readonly NotificationDto[], readIds: ReadonlySet<number>): NotificationDto[] =>
  items.map((item) => (readIds.has(item.id) ? { ...item, isRead: true } : item))
