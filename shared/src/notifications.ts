// In-app notifications (ТЗ 4.1.4-17, 4.1.5): types and response shapes used by the API and the client.
import * as z from 'zod'
import { pageSchema } from './catalog.js'
import type { PageInfo } from './catalog.js'

/** The values of `notification.type`. Nothing produces 'new_episode' yet. */
export const NOTIFICATION_TYPES = ['moderation', 'new_episode', 'payment'] as const
export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

export const NOTIFICATIONS_PAGE_SIZE = 20

export const notificationListQuerySchema = z.object({ page: pageSchema })

export interface NotificationDto {
  id: number
  type: NotificationType
  /** Plain Ukrainian text; may have several lines (a moderator's comment is on its own). */
  message: string
  isRead: boolean
  /** ISO time. */
  createdAt: string
}

/** The user's own notifications, newest first. */
export interface NotificationListResponse extends PageInfo {
  items: NotificationDto[]
  /** Of all pages. */
  unreadCount: number
}

/** The answer of the counter and of both "mark as read" requests. */
export interface UnreadCountResponse {
  unreadCount: number
}
