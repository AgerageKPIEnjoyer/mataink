import type { NotificationListResponse, UnreadCountResponse } from '@mataink/shared'
import { request } from './http.ts'

export const getNotifications = (page: number) => request<NotificationListResponse>(`/api/notifications?page=${page}`)

export const getUnreadCount = () => request<UnreadCountResponse>('/api/notifications/unread-count')

export const markNotificationRead = (id: number) =>
  request<UnreadCountResponse>(`/api/notifications/${id}/read`, { method: 'POST' })

export const markAllNotificationsRead = () =>
  request<UnreadCountResponse>('/api/notifications/read-all', { method: 'POST' })
