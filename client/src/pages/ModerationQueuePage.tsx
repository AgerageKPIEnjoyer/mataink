import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import type { ModerationQueueItem } from '@mataink/shared'
import ui from '../components/author/AuthorUi.module.css'
import { Breadcrumbs } from '../components/Breadcrumbs.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { useModerationQueue } from '../features/moderation/hooks.ts'
import {
  inspectionPath,
  numericDate,
  pageToShow,
  parseQueuePage,
  queuePagePath,
  worksCount,
} from '../features/moderation/moderation.ts'
import styles from './ModerationQueuePage.module.css'

function QueueCard({ item }: { item: ModerationQueueItem }) {
  const name = `${item.comicTitle} – Епізод ${item.episodeNumber}`
  return (
    <li className={styles.card}>
      {item.coverUrl ? (
        <img className={styles.cover} src={item.coverUrl} alt="" loading="lazy" />
      ) : (
        <span className={styles.cover} aria-hidden="true" />
      )}
      <div className={styles.about}>
        <h2 className={styles.name}>{name}</h2>
        <p className={styles.episodeTitle}>{item.episodeTitle}</p>
        <ul className={styles.genres} aria-label="Жанри">
          {item.genres.map((genre) => (
            <li key={genre.id}>{genre.name}</li>
          ))}
        </ul>
        <p className={styles.authors}>Автори: {item.authors.join(', ')}</p>
        <p className={styles.meta}>
          <span>
            Подано: <time dateTime={item.submittedAt}>{numericDate(item.submittedAt)}</time>
          </span>
          {/* Every submission is a new one: changes of published content are not moderated yet. */}
          <span className={styles.kind}>Новий</span>
        </p>
      </div>
      <Link className={ui.buttonPrimary} to={inspectionPath(item.episodeId)} aria-label={`Модерувати: ${name}`}>
        Модерувати
      </Link>
    </li>
  )
}

/** The moderator's queue, oldest first (screen 4.11, ТЗ 4.1.1-10, 4.1.2-15). */
export function ModerationQueuePage() {
  const [params] = useSearchParams()
  const { state } = useLocation() as { state: { flash?: string } | null }
  const page = parseQueuePage(params.get('page'))
  const queue = useModerationQueue(page)

  if (queue.status === 'success') {
    const shown = pageToShow(page, queue.data.totalPages)
    if (shown !== page) return <Navigate to={queuePagePath(shown)} replace state={state} />
  }

  return (
    <main className={ui.page}>
      <Breadcrumbs items={[{ label: 'Редакційні операції' }, { label: 'Черга модерації' }]} />
      <header className={styles.header}>
        <div>
          <h1 className={ui.title}>Черга модерації</h1>
          <p className={ui.subtitle}>Перевірте та затвердьте нові випуски коміксів.</p>
        </div>
        {queue.status === 'success' && (
          <p className={styles.total}>
            Всього в черзі: <strong>{worksCount(queue.data.total)}</strong>
          </p>
        )}
      </header>

      {state?.flash && (
        <p className={`${ui.banner} ${ui.bannerSuccess}`} role="status">
          {state.flash}
        </p>
      )}

      {queue.status === 'loading' && (
        <p className={ui.hint} aria-busy="true">
          Завантаження…
        </p>
      )}
      {queue.status === 'error' && <ErrorMessage error={queue.error} onRetry={queue.retry} />}
      {queue.status === 'success' &&
        (queue.data.items.length === 0 ? (
          <p className={ui.hint}>Черга порожня: нових подань немає.</p>
        ) : (
          <>
            <ul className={styles.list}>
              {queue.data.items.map((item) => (
                <QueueCard key={item.episodeId} item={item} />
              ))}
            </ul>
            <Pagination page={page} totalPages={queue.data.totalPages} hrefFor={queuePagePath} />
          </>
        ))}
    </main>
  )
}
