import { Link } from 'react-router'
import type { ComicListItem } from '@mataink/shared'
import { comicPath } from '../features/catalog/paths.ts'
import { formatRating } from '../features/catalog/format.ts'
import { StarIcon } from './icons.tsx'
import styles from './ComicCard.module.css'

/** One comic in a grid: cover with the rating, title, author names and genre tags (screens 4.1 and 4.12). */
export function ComicCard({ comic }: { comic: ComicListItem }) {
  return (
    <li className={styles.card}>
      <Link to={comicPath(comic.id)} className={styles.link}>
        <span className={styles.cover}>
          {comic.coverUrl ? (
            <img src={comic.coverUrl} alt={`Обкладинка: ${comic.title}`} loading="lazy" className={styles.image} />
          ) : (
            <span className={styles.noCover} aria-hidden="true">
              {[...comic.title][0]}
            </span>
          )}
          {comic.averageRating !== null && (
            <span className={styles.rating} title="Середня оцінка">
              <StarIcon />
              {formatRating(comic.averageRating)}
            </span>
          )}
        </span>
        <span className={styles.title}>{comic.title}</span>
        {comic.authors.length > 0 && <span className={styles.authors}>{comic.authors.join(' / ')}</span>}
        <span className={styles.genres}>
          {comic.genres.map((genre) => (
            <span key={genre.id} className={styles.genre}>
              {genre.name}
            </span>
          ))}
        </span>
      </Link>
    </li>
  )
}
