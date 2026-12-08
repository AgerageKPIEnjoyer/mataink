import { Link } from 'react-router'
import type { PurchasedEpisodeDto } from '@mataink/shared'
import { formatDate } from '../../features/catalog/format.ts'
import { episodePath } from '../../features/catalog/paths.ts'
import styles from './LibraryItem.module.css'

/** One bought episode: it opens in the reading mode. */
export function PurchaseItem({ episode }: { episode: PurchasedEpisodeDto }) {
  const to = episodePath(episode.comicId, episode.number)

  return (
    <li className={styles.item}>
      {/* The title below leads to the same page, so the keyboard stops only there. */}
      <Link to={to} className={styles.cover} tabIndex={-1} aria-hidden="true">
        {episode.previewUrl ? (
          <img src={episode.previewUrl} alt="" loading="lazy" className={styles.image} />
        ) : (
          <span className={styles.noCover}>{episode.number}</span>
        )}
      </Link>
      <div className={styles.info}>
        <h2 className={styles.title}>
          <Link to={to} className={styles.titleLink}>
            {episode.comicTitle}
          </Link>
        </h2>
        <p className={styles.episode}>
          Епізод {episode.number} · {episode.title}
        </p>
        <p className={styles.date}>Придбано {formatDate(episode.purchasedAt)}</p>
      </div>
      <Link to={to} className={styles.action} aria-label={`Читати: ${episode.comicTitle}, епізод ${episode.number}`}>
        Читати
      </Link>
    </li>
  )
}
