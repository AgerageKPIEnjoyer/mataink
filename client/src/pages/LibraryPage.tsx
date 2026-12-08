import { Link, Navigate, useSearchParams } from 'react-router'
import type { PageInfo } from '@mataink/shared'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { LibraryItem } from '../components/library/LibraryItem.tsx'
import { PurchaseItem } from '../components/library/PurchaseItem.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import { useLibrary, usePurchases } from '../features/library/hooks.ts'
import { libraryTab, pageToFallBackTo } from '../features/library/library.ts'
import type { LibraryTab } from '../features/library/library.ts'
import { LIBRARY_HOME, LIBRARY_PURCHASES } from '../features/library/paths.ts'
import page from './Page.module.css'
import styles from './LibraryPage.module.css'

const TABS: { tab: LibraryTab; label: string; to: string }[] = [
  { tab: 'saved', label: 'Збережені твори', to: LIBRARY_HOME },
  { tab: 'purchases', label: 'Придбані епізоди', to: LIBRARY_PURCHASES },
]

const Loading = () => (
  <p className={styles.empty} aria-busy="true">
    Завантаження…
  </p>
)

function Pages({ list }: { list: PageInfo }) {
  const [params] = useSearchParams()
  return <Pagination page={list.page} totalPages={list.totalPages} hrefFor={(next) => withPage(params, next)} />
}

/** Leaves a page that has nothing although the list is not empty. */
function FallBack({ to }: { to: number }) {
  const [params] = useSearchParams()
  return <Navigate to={{ search: withPage(params, to) }} replace />
}

function SavedComics({ page: pageNumber }: { page: number }) {
  const { resource, removingId, actionError, remove } = useLibrary(pageNumber)

  if (resource.status === 'loading') return <Loading />
  if (resource.status === 'error') return <ErrorMessage error={resource.error} onRetry={resource.retry} />
  const fallBack = pageToFallBackTo(resource.data)
  if (fallBack !== null) return <FallBack to={fallBack} />

  return (
    <>
      {actionError && (
        <p className={styles.error} role="alert">
          {actionError}
        </p>
      )}
      {resource.data.total === 0 ? (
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
          <Pages list={resource.data} />
        </>
      )}
    </>
  )
}

function Purchases({ page: pageNumber }: { page: number }) {
  const resource = usePurchases(pageNumber)

  if (resource.status === 'loading') return <Loading />
  if (resource.status === 'error') return <ErrorMessage error={resource.error} onRetry={resource.retry} />
  const fallBack = pageToFallBackTo(resource.data)
  if (fallBack !== null) return <FallBack to={fallBack} />

  if (resource.data.total === 0) {
    return (
      <p className={styles.empty}>
        Ви ще не придбали жодного епізоду. <Link to="/">Перейти до каталогу</Link>
      </p>
    )
  }
  return (
    <>
      <ul className={styles.list}>
        {resource.data.items.map((episode) => (
          <PurchaseItem key={`${episode.comicId}/${episode.number}`} episode={episode} />
        ))}
      </ul>
      <Pages list={resource.data} />
    </>
  )
}

/** The reader's saved comics and bought episodes (screen 4.13, ТЗ 4.1.1-12, 4.1.2-09). */
export function LibraryPage() {
  const [params] = useSearchParams()
  const { page: pageNumber } = parseSearchParams(params)
  const current = libraryTab(params)

  return (
    <main className={page.page}>
      <h1 className={page.title}>Моя бібліотека</h1>
      <nav className={styles.tabs} aria-label="Розділи бібліотеки">
        {TABS.map(({ tab, label, to }) => (
          <Link
            key={tab}
            to={to}
            className={tab === current ? `${styles.tab} ${styles.current}` : styles.tab}
            aria-current={tab === current ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
        {/* The reading history is not built. */}
        <span className={`${styles.tab} ${styles.later}`} aria-disabled="true">
          Історія читання
          <span className={styles.laterNote}>Буде доступно пізніше</span>
        </span>
      </nav>

      {current === 'saved' ? <SavedComics page={pageNumber} /> : <Purchases page={pageNumber} />}
    </main>
  )
}
