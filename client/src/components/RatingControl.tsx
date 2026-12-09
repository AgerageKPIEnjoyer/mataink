import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import type { RatingAccess, RatingResponse } from '@mataink/shared'
import { useSessionKey } from '../features/auth/useSessionKey.ts'
import { useRating } from '../features/rating/hooks.ts'
import { ratingControlKind, starFill, starLabel, STAR_VALUES } from '../features/rating/rating.ts'
import { StarIcon } from './icons.tsx'
import { RatingStars } from './RatingStars.tsx'
import styles from './RatingControl.module.css'

interface ComicRatingProps {
  comicId: number
  initial: RatingResponse
  access: RatingAccess
  /** Shown next to the average (the views). */
  children: ReactNode
}

/**
 * The average of the comic and the reader's own rating (ТЗ 4.1.1-05, 4.1.5-07): the average is shown to everybody;
 * a reader chooses 1–5 stars (a radio group: arrow keys move and choose, the choice is also a click) and can remove it.
 */
export function ComicRating({ comicId, initial, access, children }: ComicRatingProps) {
  const { role } = useSessionKey()
  const { rating, pending, error, rate, clear } = useRating(comicId, initial)
  const kind = ratingControlKind(access, role)

  return (
    <div className={styles.block}>
      <RatingStars rating={rating.averageRating} count={rating.ratingsCount} />
      {children}
      {kind === 'rate' && (
        <RatingChoice mine={rating.myRating} pending={pending} error={error} onRate={rate} onClear={clear} />
      )}
      {kind === 'login' && <LoginToRate />}
      {kind === 'own_comic' && <p className={styles.note}>Автор не може оцінювати власний комікс.</p>}
    </div>
  )
}

/** A guest is sent to the login and comes back to this page, as with the library button. */
function LoginToRate() {
  const { pathname, search } = useLocation()
  return (
    <Link to="/login" state={{ from: `${pathname}${search}` }} className={styles.loginLink}>
      <StarIcon />
      Увійдіть, щоб оцінити
    </Link>
  )
}

interface RatingChoiceProps {
  mine: number | null
  pending: boolean
  error: string | null
  onRate: (value: number) => void
  onClear: () => void
}

function RatingChoice({ mine, pending, error, onRate, onClear }: RatingChoiceProps) {
  const id = useId()
  const [hover, setHover] = useState<number | null>(null)

  return (
    <div className={styles.choice} aria-busy={pending || undefined}>
      <span className={styles.label} id={`${id}-label`}>
        Ваша оцінка
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${id}-error` : undefined}
        className={styles.group}
        onMouseLeave={() => setHover(null)}
      >
        {STAR_VALUES.map((star) => (
          <label
            key={star}
            className={`${styles.star} ${styles[starFill(star, mine, hover)]}`}
            onMouseEnter={() => setHover(star)}
          >
            <input
              type="radio"
              name={`${id}-rating`}
              value={star}
              checked={mine === star}
              aria-label={starLabel(star)}
              className={styles.input}
              onChange={() => onRate(star)}
            />
            <StarIcon />
          </label>
        ))}
      </div>
      <span className={styles.value} aria-live="polite">
        {mine === null ? '' : `${mine} з 5`}
      </span>
      {mine !== null && (
        <button type="button" className={styles.clear} onClick={onClear} disabled={pending}>
          Прибрати оцінку
        </button>
      )}
      {error && (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
