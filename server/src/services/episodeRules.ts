// Rules of the episode life cycle that do not need the database (ТЗ 4.1.5).
import { AUTHOR_MESSAGES } from '@mataink/shared'
import type { EpisodeEditMode, EpisodeStatus } from '@mataink/shared'
import { episodeLockedError } from '../errors.js'
import type { OwnEpisodeRow } from '../repositories/comicAuthoring.js'

/**
 * What the author may change: everything in a draft and after a return; only the price once the episode is approved
 * or published (a price change applies at once and is not moderated, ТЗ 4.1.5); nothing on moderation or after a
 * rejection.
 */
export function editModeOf(status: EpisodeStatus): EpisodeEditMode {
  switch (status) {
    case 'draft':
    case 'returned':
      return 'full'
    case 'approved':
    case 'published':
      return 'price_only'
    case 'on_moderation':
    case 'rejected':
      return 'read_only'
  }
}

/** The 409 for a change that the current status does not allow. */
export function lockedEpisodeError(status: EpisodeStatus) {
  return episodeLockedError(
    editModeOf(status) === 'price_only' ? AUTHOR_MESSAGES.publishedPriceOnly : AUTHOR_MESSAGES.episodeReadOnly,
  )
}

/**
 * What is still missing before the episode can go to the moderator: the episode itself, and the project, whose
 * metadata is moderated together with its first episode. Empty when the episode cannot be submitted at all
 * (the status check comes first).
 */
export function submitIssuesOf(episode: OwnEpisodeRow): string[] {
  if (editModeOf(episode.status) !== 'full') {
    return []
  }
  const issues: string[] = []
  if (!episode.previewKey) issues.push('Завантажте превʼю епізоду')
  if (episode.pageCount < 1) issues.push('Додайте принаймні одну сторінку')
  if (!episode.comicCoverKey) issues.push('Додайте обкладинку проєкту')
  if (episode.comicSynopsis.trim() === '') issues.push('Додайте анотацію проєкту')
  if (episode.genreCount < 1) issues.push('Оберіть жанри проєкту')
  if (episode.creditCount < 1) issues.push('Додайте принаймні одного автора проєкту')
  return issues
}
