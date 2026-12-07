// Texts of the author cabinet that depend on the data.
import type { AuthorEpisodeItem } from '@mataink/shared'

export const episodeTitle = (episode: Pick<AuthorEpisodeItem, 'number' | 'title'>): string =>
  `Епізод ${episode.number}: ${episode.title}`

/** What happens to the episode when it is deleted: the same words as the server's two outcomes. */
export const episodeAfterDelete = (episode: Pick<AuthorEpisodeItem, 'willHide'>): string =>
  episode.willHide
    ? 'Епізод буде приховано: його купили читачі або на нього є вердикт модератора. Ті, хто купив епізод, збережуть доступ.'
    : 'Епізод буде видалено назавжди разом зі сторінками. Це не можна скасувати.'
