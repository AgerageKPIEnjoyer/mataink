import { averageLabel, averageText } from '../features/rating/rating.ts'
import { StarIcon } from './icons.tsx'
import styles from './RatingStars.module.css'

const STARS = [1, 2, 3, 4, 5]

/** Read-only average rating: five stars, the average and the number of ratings, «4.6 (8)». */
export function RatingStars({ rating, count }: { rating: number | null; count: number }) {
  if (rating === null || count === 0) {
    return <span className={styles.none}>Ще немає оцінок</span>
  }
  const filled = Math.round(rating)
  return (
    <span className={styles.rating} role="img" aria-label={averageLabel(rating, count)}>
      <span className={styles.stars} aria-hidden="true">
        {STARS.map((star) => (
          <span key={star} className={star <= filled ? styles.on : styles.off}>
            <StarIcon />
          </span>
        ))}
      </span>
      <span aria-hidden="true">{averageText(rating, count)}</span>
    </span>
  )
}
