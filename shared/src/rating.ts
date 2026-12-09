// Ratings of comics (ТЗ 4.1.5-07): the request body, the answers and what the comic page offers. Used by the API and
// the client.
import * as z from 'zod'

export const RATING_MIN = 1
export const RATING_MAX = 5

export const RATING_MESSAGES = {
  invalid: 'Оцінка має бути цілим числом від 1 до 5',
  ownComic: 'Автор не може оцінювати власний комікс',
} as const

const ratingError = { error: RATING_MESSAGES.invalid }

/** Body of PUT /api/comics/:comicId/rating. */
export const ratingBodySchema = z.object({
  rating: z.number(ratingError).int(ratingError).min(RATING_MIN, ratingError).max(RATING_MAX, ratingError),
})

export type RatingRequest = z.input<typeof ratingBodySchema>

/**
 * What the comic page offers this viewer for rating:
 * - 'open': the viewer may rate the comic (a guest is sent to the login first);
 * - 'own_comic': the viewer is its author, who cannot rate it;
 * - 'unavailable': a moderator (not a reader, ТЗ 4.1.2-23), or the comic is hidden. The stars only show the average.
 */
export type RatingAccess = 'open' | 'own_comic' | 'unavailable'

/** The answer of setting and of removing a rating, and the numbers of the comic page: all of them are current. */
export interface RatingResponse {
  /** The signed-in reader's own rating; null when there is none. */
  myRating: number | null
  /** Null when nobody has rated the comic. One decimal place. */
  averageRating: number | null
  ratingsCount: number
}
