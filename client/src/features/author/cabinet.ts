// Texts of the author cabinet that depend on the data.
import { AUTHOR_MESSAGES } from '@mataink/shared'
import type { AuthorEpisodeItem, AuthorHiddenEpisodeItem } from '@mataink/shared'

export const episodeTitle = (episode: Pick<AuthorEpisodeItem, 'number' | 'title'>): string =>
  `Епізод ${episode.number}: ${episode.title}`

/** Why an episode cannot be deleted right now, or null. The server refuses it too (409). */
export const episodeDeleteBlock = (episode: Pick<AuthorEpisodeItem, 'status'>): string | null =>
  episode.status === 'on_moderation' ? AUTHOR_MESSAGES.deleteOnModeration : null

/** Why a whole project cannot be deleted right now (one of its episodes is on moderation), or null. */
export const comicDeleteBlock = (comic: { episodes: Pick<AuthorEpisodeItem, 'status'>[] }): string | null =>
  comic.episodes.some((episode) => episode.status === 'on_moderation') ? AUTHOR_MESSAGES.deleteComicOnModeration : null

/** The line of a hidden episode: its stored number, so a gap (1, 3, 4) stays visible. */
export const hiddenEpisodeTitle = (episode: Pick<AuthorHiddenEpisodeItem, 'number' | 'title'>): string =>
  `Епізод ${episode.number}: ${episode.title}`

/** Why a hidden episode has no «Відновити», or null when it has. */
export const restoreBlock = (episode: Pick<AuthorHiddenEpisodeItem, 'restorable'>): string | null =>
  episode.restorable ? null : AUTHOR_MESSAGES.restoreRejected

/** What happens to the episode when it is deleted: the same words as the server's two outcomes. */
export const episodeAfterDelete = (episode: Pick<AuthorEpisodeItem, 'willHide'>): string =>
  episode.willHide
    ? 'Епізод буде приховано: його купили читачі або на нього є вердикт модератора. Ті, хто купив епізод, збережуть доступ.'
    : 'Епізод буде видалено назавжди разом зі сторінками. Це не можна скасувати.'
