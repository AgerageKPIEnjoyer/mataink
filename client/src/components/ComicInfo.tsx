import { useState } from 'react'
import { Link } from 'react-router'
import type { ComicDetail } from '@mataink/shared'
import { formatViews, pluralize } from '../features/catalog/format.ts'
import { searchPath } from '../features/catalog/paths.ts'
import { ViewsIcon } from './icons.tsx'
import { LibraryButton } from './library/LibraryButton.tsx'
import { ComicRating } from './RatingControl.tsx'
import styles from './ComicInfo.module.css'

const LONG_SYNOPSIS = 360

const viewsText = (count: number): string =>
  count < 1000 ? `${count} ${pluralize(count, 'перегляд', 'перегляди', 'переглядів')}` : `${formatViews(count)} переглядів`

/** Credits as «Сценарій: A, B» lines, one line per role, in the order the roles first appear. */
function creditsByRole(credits: ComicDetail['credits']): { role: string; names: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const credit of credits) {
    groups.set(credit.role, [...(groups.get(credit.role) ?? []), credit.name])
  }
  return [...groups].map(([role, names]) => ({ role, names }))
}

/** Cover, title, genres, rating (with the reader's own), views, authors and synopsis of a comic (screen 4.5). */
export function ComicInfo({ comic }: { comic: ComicDetail }) {
  const [expanded, setExpanded] = useState(false)
  const long = comic.synopsis.length > LONG_SYNOPSIS

  return (
    <section className={styles.card}>
      <div className={styles.coverColumn}>
        {comic.coverUrl ? (
          <img src={comic.coverUrl} alt={`Обкладинка: ${comic.title}`} className={styles.cover} />
        ) : (
          <div className={styles.noCover} aria-hidden="true">
            {[...comic.title][0]}
          </div>
        )}
        <LibraryButton key={comic.id} comicId={comic.id} initial={comic.libraryState} />
      </div>

      <div className={styles.info}>
        <h1 className={styles.title}>{comic.title}</h1>
        <ul className={styles.genres}>
          {comic.genres.map((genre) => (
            <li key={genre.id}>
              <Link
                to={searchPath({ q: '', genre: genre.id, sort: 'newest', page: 1 })}
                className={styles.genre}
              >
                {genre.name}
              </Link>
            </li>
          ))}
        </ul>

        <div className={styles.stats}>
          <ComicRating
            key={`${comic.id}:${comic.myRating}:${comic.ratingAccess}:${comic.averageRating}:${comic.ratingsCount}`}
            comicId={comic.id}
            initial={{ myRating: comic.myRating, averageRating: comic.averageRating, ratingsCount: comic.ratingsCount }}
            access={comic.ratingAccess}
          >
            <span className={styles.views}>
              <ViewsIcon />
              {viewsText(comic.viewsCount)}
            </span>
          </ComicRating>
        </div>

        {comic.credits.length > 0 && (
          <div className={styles.block}>
            <h2 className={styles.blockTitle}>Автори</h2>
            <dl className={styles.credits}>
              {creditsByRole(comic.credits).map((group) => (
                <div key={group.role} className={styles.credit}>
                  <dt>{group.role}:</dt>
                  <dd>{group.names.join(', ')}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {comic.synopsis !== '' && (
          <div className={styles.block}>
            <h2 className={styles.blockTitle}>Анотація</h2>
            <p className={long && !expanded ? `${styles.synopsis} ${styles.clamped}` : styles.synopsis}>
              {comic.synopsis}
            </p>
            {long && (
              <button type="button" className={styles.more} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Згорнути' : 'Читати далі'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
