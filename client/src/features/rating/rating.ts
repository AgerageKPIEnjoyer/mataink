// The decisions and the wording of the rating stars on the comic page (ТЗ 4.1.1-05, 4.1.5-07).
import type { RatingAccess, UserRole } from '@mataink/shared'
import { formatRating, pluralize } from '../catalog/format.ts'

export const STAR_VALUES = [1, 2, 3, 4, 5] as const

/**
 * 'rate': the signed-in reader chooses a value; 'login': a guest, who is sent to the login first; 'own_comic': the
 * author, who cannot rate the comic; 'none': only the average is shown (a moderator is not a reader, ТЗ 4.1.2-23,
 * and a hidden comic cannot be rated). `role` is null for a guest.
 */
export type RatingControlKind = 'rate' | 'login' | 'own_comic' | 'none'

export function ratingControlKind(access: RatingAccess, role: UserRole | null): RatingControlKind {
  if (role === 'moderator' || access === 'unavailable') return 'none'
  if (access === 'own_comic') return 'own_comic'
  return role === null ? 'login' : 'rate'
}

/** How a star is drawn: the reader's own rating, a preview under the pointer, or empty. The preview wins. */
export type StarFill = 'mine' | 'preview' | 'off'

export function starFill(star: number, mine: number | null, hover: number | null): StarFill {
  if (hover !== null) return star <= hover ? 'preview' : 'off'
  return mine !== null && star <= mine ? 'mine' : 'off'
}

/** «4.6 (8)»: the average and how many ratings it is made of. */
export const averageText = (average: number, count: number): string => `${formatRating(average)} (${count})`

export const ratingsCountText = (count: number): string =>
  `${count} ${pluralize(count, 'оцінка', 'оцінки', 'оцінок')}`

/** What a screen reader says for the average. */
export const averageLabel = (average: number, count: number): string =>
  `Середня оцінка ${formatRating(average)} з 5, ${ratingsCountText(count)}`

/** What a screen reader says for one star of the radio group. */
export const starLabel = (star: number): string => `${star} з 5`
