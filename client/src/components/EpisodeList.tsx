import { Link } from 'react-router'
import type { EpisodeListItem, EpisodeListResponse } from '@mataink/shared'
import { episodeBadge } from '../features/catalog/episodes.ts'
import { likesDisplayLabel } from '../features/like/like.ts'
import { formatDate, pluralize } from '../features/catalog/format.ts'
import { episodePath } from '../features/catalog/paths.ts'
import type { Resource } from '../features/useResource.ts'
import { ErrorMessage } from './ErrorMessage.tsx'
import { HeartIcon } from './icons.tsx'
import { Pagination } from './Pagination.tsx'
import styles from './EpisodeList.module.css'

interface EpisodeListProps {
  comicId: number
  resource: Resource<EpisodeListResponse>
  hrefFor: (page: number) => string
}

function EpisodeRow({ comicId, episode }: { comicId: number; episode: EpisodeListItem }) {
  const badge = episodeBadge(episode)
  return (
    <li>
      <Link to={episodePath(comicId, episode.number)} className={styles.row}>
        {episode.previewUrl ? (
          <img src={episode.previewUrl} alt="" loading="lazy" className={styles.preview} />
        ) : (
          <span className={styles.preview} aria-hidden="true" />
        )}
        <span className={styles.text}>
          <span className={styles.name}>
            Епізод {episode.number}
            <span className={styles.episodeTitle}>{episode.title}</span>
          </span>
          <span className={styles.date}>{formatDate(episode.publishedAt)}</span>
        </span>
        <span
          className={episode.liked ? `${styles.likes} ${styles.liked}` : styles.likes}
          title={likesDisplayLabel(episode.likesCount, episode.liked)}
          role="img"
          aria-label={likesDisplayLabel(episode.likesCount, episode.liked)}
        >
          <HeartIcon filled={episode.liked} />
          <span aria-hidden="true">{episode.likesCount.toLocaleString('uk-UA')}</span>
        </span>
        <span className={`${styles.badge} ${styles[badge.kind]}`}>{badge.label}</span>
      </Link>
    </li>
  )
}

/** The episodes of a comic, 10 per page, with free / price / purchased badges (screen 4.5). */
export function EpisodeList({ comicId, resource, hrefFor }: EpisodeListProps) {
  const total = resource.status === 'success' ? resource.data.total : null

  return (
    <section className={styles.card} aria-labelledby="episodes-heading">
      <header className={styles.header}>
        <h2 id="episodes-heading" className={styles.heading}>
          Епізоди
        </h2>
        {total !== null && (
          <span className={styles.count}>
            {total} {pluralize(total, 'епізод', 'епізоди', 'епізодів')}
          </span>
        )}
      </header>

      {resource.status === 'error' && <ErrorMessage error={resource.error} onRetry={resource.retry} />}
      {resource.status === 'loading' && (
        <ul className={styles.list} aria-busy="true" aria-label="Завантаження">
          {Array.from({ length: 5 }, (_, index) => (
            <li key={index} className={styles.skeleton} />
          ))}
        </ul>
      )}
      {resource.status === 'success' &&
        (resource.data.items.length === 0 ? (
          <p className={styles.empty}>Епізодів поки немає.</p>
        ) : (
          <>
            <ul className={styles.list}>
              {resource.data.items.map((episode) => (
                <EpisodeRow key={episode.number} comicId={comicId} episode={episode} />
              ))}
            </ul>
            <Pagination page={resource.data.page} totalPages={resource.data.totalPages} hrefFor={hrefFor} />
          </>
        ))}
    </section>
  )
}
