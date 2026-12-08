import type { NotificationDto } from '@mataink/shared'
import { formatDateTime, NOTIFICATION_TYPE_LABELS } from '../../features/notifications/notifications.ts'
import styles from './NotificationItem.module.css'

interface NotificationItemProps {
  item: NotificationDto
  onRead: (id: number) => void
  /** The bell's menu cuts long messages off. */
  compact?: boolean
}

/** A press marks an unread notification as read; there is nowhere to go to from it. */
export function NotificationItem({ item, onRead, compact = false }: NotificationItemProps) {
  const className = [styles.item, item.isRead ? styles.read : styles.unread, compact ? styles.compact : ''].join(' ')
  return (
    // Stays a button when read, so the keyboard focus is not lost on the press that reads it.
    <button
      type="button"
      className={className}
      aria-disabled={item.isRead}
      title={item.isRead ? undefined : 'Позначити як прочитане'}
      onClick={() => {
        if (!item.isRead) onRead(item.id)
      }}
    >
      <span className={styles.head}>
        {!item.isRead && <span className="visually-hidden">Непрочитане.</span>}
        <span className={styles.type}>{NOTIFICATION_TYPE_LABELS[item.type]}</span>
        <time className={styles.time} dateTime={item.createdAt}>
          {formatDateTime(item.createdAt)}
        </time>
      </span>
      <span className={styles.message}>{item.message}</span>
    </button>
  )
}
