import { formatRating } from '../features/catalog/format.ts'
import { StarIcon } from './icons.tsx'
import styles from './RatingStars.module.css'

const STARS = [1, 2, 3, 4, 5]

/** Read-only average rating: five stars and the number. */
export function RatingStars({ rating }: { rating: number | null }) {
  if (rating === null) {
    return <span className={styles.none}>Ще немає оцінок</span>
  }
  const filled = Math.round(rating)
  return (
    <span className={styles.rating} role="img" aria-label={`Середня оцінка ${formatRating(rating)} з 5`}>
      <span className={styles.stars} aria-hidden="true">
        {STARS.map((star) => (
          <span key={star} className={star <= filled ? styles.on : styles.off}>
            <StarIcon />
          </span>
        ))}
      </span>
      <span aria-hidden="true">({formatRating(rating)})</span>
    </span>
  )
}
