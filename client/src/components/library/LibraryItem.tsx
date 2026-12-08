import { Link } from 'react-router'
import type { ComicListItem } from '@mataink/shared'
import { comicPath } from '../../features/catalog/paths.ts'
import styles from './LibraryItem.module.css'

interface LibraryItemProps {
  comic: ComicListItem
  removing: boolean
  onRemove: (comicId: number) => void
}

/** One saved comic (screen 4.13): cover, title, genres and «Прибрати». */
export function LibraryItem({ comic, removing, onRemove }: LibraryItemProps) {
  return (
    <li className={styles.item}>
      {/* The title below leads to the same page, so the keyboard stops only there. */}
      <Link to={comicPath(comic.id)} className={styles.cover} tabIndex={-1} aria-hidden="true">
        {comic.coverUrl ? (
          <img src={comic.coverUrl} alt="" loading="lazy" className={styles.image} />
        ) : (
          <span className={styles.noCover}>{[...comic.title][0]}</span>
        )}
      </Link>
      <div className={styles.info}>
        <h2 className={styles.title}>
          <Link to={comicPath(comic.id)} className={styles.titleLink}>
            {comic.title}
          </Link>
        </h2>
        <p className={styles.genres}>{comic.genres.map((genre) => genre.name).join(' / ')}</p>
      </div>
      <button
        type="button"
        className={styles.remove}
        disabled={removing}
        aria-label={`Прибрати «${comic.title}» з бібліотеки`}
        onClick={() => onRemove(comic.id)}
      >
        Прибрати
      </button>
    </li>
  )
}
