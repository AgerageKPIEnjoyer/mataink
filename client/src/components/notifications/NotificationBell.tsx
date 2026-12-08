import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { badgeText, bellLabel, BELL_ITEMS } from '../../features/notifications/notifications.ts'
import { useNotifications } from '../../features/notifications/notificationsContext.ts'
import { NOTIFICATIONS_HOME } from '../../features/notifications/paths.ts'
import { useNotificationList } from '../../features/notifications/useNotificationList.ts'
import { ErrorMessage } from '../ErrorMessage.tsx'
import { BellIcon } from '../icons.tsx'
import { NotificationItem } from './NotificationItem.tsx'
import styles from './NotificationBell.module.css'

/** Loaded when the menu is opened, so it is always current. */
function LatestNotifications() {
  const { resource, items, actionError, markRead } = useNotificationList(1)
  return (
    <>
      {resource.status === 'loading' && (
        <p className={styles.note} aria-busy="true">
          Завантаження…
        </p>
      )}
      {resource.status === 'error' && <ErrorMessage error={resource.error} onRetry={resource.retry} />}
      {resource.status === 'success' &&
        (items.length === 0 ? (
          <p className={styles.note}>Сповіщень поки немає.</p>
        ) : (
          <ul className={styles.list}>
            {items.slice(0, BELL_ITEMS).map((item) => (
              <li key={item.id}>
                <NotificationItem item={item} onRead={markRead} compact />
              </li>
            ))}
          </ul>
        ))}
      {actionError && (
        <p className={styles.error} role="alert">
          {actionError}
        </p>
      )}
    </>
  )
}

/** The bell of the header with the unread counter and a menu of the latest notifications. */
export function NotificationBell() {
  const { pathname } = useLocation()
  const { unreadCount } = useNotifications()
  const [openOn, setOpenOn] = useState<string | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const open = openOn !== null
  const badge = badgeText(unreadCount)

  // Leaving the page closes the menu.
  if (openOn !== null && openOn !== pathname) setOpenOn(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpenOn(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenOn(null)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className={styles.menu} ref={container}>
      <button
        type="button"
        ref={toggle}
        className={styles.bell}
        aria-label={bellLabel(unreadCount)}
        aria-expanded={open}
        onClick={() => setOpenOn(open ? null : pathname)}
      >
        <BellIcon />
        {badge && (
          <span className={styles.badge} aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      {open && (
        <div className={styles.dropdown} role="region" aria-label="Останні сповіщення">
          <LatestNotifications />
          <Link to={NOTIFICATIONS_HOME} className={styles.all} onClick={() => setOpenOn(null)}>
            Усі сповіщення
          </Link>
        </div>
      )}
    </div>
  )
}
