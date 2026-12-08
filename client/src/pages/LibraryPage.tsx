import { Link, Navigate, useSearchParams } from 'react-router'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { LibraryItem } from '../components/library/LibraryItem.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import { useLibrary } from '../features/library/hooks.ts'
import { pageToFallBackTo } from '../features/library/library.ts'
import page from './Page.module.css'
import styles from './LibraryPage.module.css'

/** Parts of screen 4.13 that are not built yet. */
const LATER_TABS = ['Придбані епізоди', 'Історія читання']

/** The reader's saved comics, the latest addition first (screen 4.13, ТЗ 4.1.1-12). */
export function LibraryPage() {
  const [params] = useSearchParams()
  const { page: pageNumber } = parseSearchParams(params)
  const { resource, removingId, actionError, remove } = useLibrary(pageNumber)

  if (resource.status === 'success') {
    const fallBack = pageToFallBackTo(resource.data)
    if (fallBack !== null) return <Navigate to={{ search: withPage(params, fallBack) }} replace />
  }

  return (
    <main className={page.page}>
      <h1 className={page.title}>Моя бібліотека</h1>
      <ul className={styles.tabs}>
        <li className={`${styles.tab} ${styles.current}`} aria-current="page">
          Збережені твори
        </li>
        {LATER_TABS.map((label) => (
          <li key={label} className={`${styles.tab} ${styles.later}`} aria-disabled="true">
            {label}
            <span className={styles.laterNote}>Буде доступно пізніше</span>
          </li>
        ))}
      </ul>

      {actionError && (
        <p className={styles.error} role="alert">
          {actionError}
        </p>
      )}

      {resource.status === 'loading' && (
        <p className={styles.empty} aria-busy="true">
          Завантаження…
        </p>
      )}
      {resource.status === 'error' && <ErrorMessage error={resource.error} onRetry={resource.retry} />}
      {resource.status === 'success' &&
        (resource.data.total === 0 ? (
          <p className={styles.empty}>
            У бібліотеці ще немає коміксів. <Link to="/">Перейти до каталогу</Link>
          </p>
        ) : (
          <>
            <ul className={styles.list}>
              {resource.data.items.map((comic) => (
                <LibraryItem key={comic.id} comic={comic} removing={removingId === comic.id} onRemove={remove} />
              ))}
            </ul>
            <Pagination
              page={resource.data.page}
              totalPages={resource.data.totalPages}
              hrefFor={(next) => withPage(params, next)}
            />
          </>
        ))}
    </main>
  )
}
