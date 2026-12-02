import { Link } from 'react-router'
import { pageWindow } from '../features/catalog/pagination.ts'
import styles from './Pagination.module.css'

interface PaginationProps {
  page: number
  totalPages: number
  /** The address of another page, e.g. "?page=2". */
  hrefFor: (page: number) => string
}

export function Pagination({ page, totalPages, hrefFor }: PaginationProps) {
  if (totalPages <= 1) return null

  return (
    <nav aria-label="Сторінки" className={styles.nav}>
      <ul className={styles.list}>
        <li>
          {page > 1 ? (
            <Link to={hrefFor(page - 1)} className={styles.item} aria-label="Попередня сторінка">
              ‹
            </Link>
          ) : (
            <span className={`${styles.item} ${styles.disabled}`} aria-hidden="true">
              ‹
            </span>
          )}
        </li>
        {pageWindow(page, totalPages).map((item, index) => (
          <li key={item === 'gap' ? `gap${index}` : item}>
            {item === 'gap' ? (
              <span className={styles.gap}>…</span>
            ) : item === page ? (
              <span className={`${styles.item} ${styles.current}`} aria-current="page">
                {item}
              </span>
            ) : (
              <Link to={hrefFor(item)} className={styles.item} aria-label={`Сторінка ${item}`}>
                {item}
              </Link>
            )}
          </li>
        ))}
        <li>
          {page < totalPages ? (
            <Link to={hrefFor(page + 1)} className={styles.item} aria-label="Наступна сторінка">
              ›
            </Link>
          ) : (
            <span className={`${styles.item} ${styles.disabled}`} aria-hidden="true">
              ›
            </span>
          )}
        </li>
      </ul>
    </nav>
  )
}
