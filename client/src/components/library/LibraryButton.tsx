import { Link, useLocation } from 'react-router'
import type { LibraryState } from '@mataink/shared'
import { useLibraryButton } from '../../features/library/hooks.ts'
import { BookmarkIcon } from '../icons.tsx'
import styles from './LibraryButton.module.css'

/** «Додати до бібліотеки» on the comic page (ТЗ 4.1.1-05). */
export function LibraryButton({ comicId, initial }: { comicId: number; initial: LibraryState }) {
  const { pathname, search } = useLocation()
  const { kind, pending, error, toggle } = useLibraryButton(comicId, initial)

  if (kind === 'hidden') return null
  if (kind === 'login') {
    return (
      <Link to="/login" state={{ from: `${pathname}${search}` }} className={styles.button}>
        <BookmarkIcon />
        Додати до бібліотеки
      </Link>
    )
  }
  return (
    <div className={styles.wrapper}>
      <button
        type="button"
        className={kind === 'remove' ? `${styles.button} ${styles.added}` : styles.button}
        onClick={toggle}
        disabled={pending}
      >
        <BookmarkIcon />
        {kind === 'remove' ? 'Прибрати з бібліотеки' : 'Додати до бібліотеки'}
      </button>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
