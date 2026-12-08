import { useSearchParams } from 'react-router'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { NotificationItem } from '../components/notifications/NotificationItem.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import { useNotifications } from '../features/notifications/notificationsContext.ts'
import { useNotificationList } from '../features/notifications/useNotificationList.ts'
import page from './Page.module.css'
import styles from './NotificationsPage.module.css'

/** All the user's notifications, newest first (ТЗ 4.1.5). */
export function NotificationsPage() {
  const [params] = useSearchParams()
  const { page: pageNumber } = parseSearchParams(params)
  const { resource, items, actionError, markRead, markAllRead } = useNotificationList(pageNumber)
  const { unreadCount } = useNotifications()
  const nothingUnread = unreadCount === 0 && items.every((item) => item.isRead)

  return (
    <main className={page.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Сповіщення</h1>
        <button
          type="button"
          className={styles.readAll}
          disabled={resource.status !== 'success' || nothingUnread}
          onClick={markAllRead}
        >
          Позначити всі як прочитані
        </button>
      </header>

      {actionError && (
        <p className={styles.error} role="alert">
          {actionError}
        </p>
      )}

      <section className={styles.card}>
        {resource.status === 'loading' && (
          <p className={styles.empty} aria-busy="true">
            Завантаження…
          </p>
        )}
        {resource.status === 'error' && <ErrorMessage error={resource.error} onRetry={resource.retry} />}
        {resource.status === 'success' &&
          (items.length === 0 ? (
            <p className={styles.empty}>
              {resource.data.total === 0 ? 'Сповіщень поки немає.' : 'На цій сторінці сповіщень немає.'}
            </p>
          ) : (
            <ul className={styles.list}>
              {items.map((item) => (
                <li key={item.id}>
                  <NotificationItem item={item} onRead={markRead} />
                </li>
              ))}
            </ul>
          ))}
      </section>
      {resource.status === 'success' && (
        <Pagination
          page={resource.data.page}
          totalPages={resource.data.totalPages}
          hrefFor={(next) => withPage(params, next)}
        />
      )}
    </main>
  )
}
