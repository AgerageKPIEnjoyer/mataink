import type { ReactNode } from 'react'
import type { ComicListResponse } from '@mataink/shared'
import type { Resource } from '../features/useResource.ts'
import { ComicCard } from './ComicCard.tsx'
import { ErrorMessage } from './ErrorMessage.tsx'
import { Pagination } from './Pagination.tsx'
import styles from './ComicResults.module.css'

interface ComicResultsProps {
  resource: Resource<ComicListResponse>
  /** The line above the grid. The total is null until the list has loaded. */
  heading: (total: number | null) => ReactNode
  emptyText: string
  hrefFor: (page: number) => string
}

const SKELETON_CARDS = 10

/** The grid of comics with its loading, error and empty states and the pager (catalog and search results). */
export function ComicResults({ resource, heading, emptyText, hrefFor }: ComicResultsProps) {
  if (resource.status === 'error') {
    return <ErrorMessage error={resource.error} onRetry={resource.retry} />
  }
  if (resource.status === 'loading') {
    return (
      <section aria-busy="true" aria-label="Завантаження">
        <div className={styles.heading}>{heading(null)}</div>
        <ul className={styles.grid} aria-hidden="true">
          {Array.from({ length: SKELETON_CARDS }, (_, index) => (
            <li key={index} className={styles.skeleton} />
          ))}
        </ul>
      </section>
    )
  }

  const { items, total, page, totalPages } = resource.data
  return (
    <section>
      <div className={styles.heading}>{heading(total)}</div>
      {items.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <ul className={styles.grid}>
          {items.map((comic) => (
            <ComicCard key={comic.id} comic={comic} />
          ))}
        </ul>
      )}
      <Pagination page={page} totalPages={totalPages} hrefFor={hrefFor} />
    </section>
  )
}
