// The decisions and the wording of the like button at the end of an episode (ТЗ 4.1.5-08).
import type { LikeAccess, UserRole } from '@mataink/shared'
import { pluralize } from '../catalog/format.ts'

/**
 * 'toggle': the signed-in reader likes or takes the like back; 'login': a guest, who is sent to the login first;
 * 'own_episode': the author, who cannot like the episode; 'none': only the count is shown (a moderator is not a reader,
 * ТЗ 4.1.2-23, and a locked episode cannot be liked). `role` is null for a guest.
 */
export type LikeControlKind = 'toggle' | 'login' | 'own_episode' | 'none'

export function likeControlKind(access: LikeAccess, role: UserRole | null): LikeControlKind {
  if (role === 'moderator' || access === 'unavailable') return 'none'
  if (access === 'own_episode') return 'own_episode'
  return role === null ? 'login' : 'toggle'
}

/** What is read aloud next to the button: «12 вподобань». */
export const likesCountText = (count: number): string =>
  `${count} ${pluralize(count, 'вподобання', 'вподобання', 'вподобань')}`

/** The tooltip and the label of the display in the episode list. */
export const likesDisplayLabel = (count: number, liked: boolean): string =>
  liked ? `${likesCountText(count)}, серед них і ваше` : likesCountText(count)
