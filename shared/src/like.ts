// Likes of episodes (ТЗ 4.1.5-08): the answers and what the reader page offers. Used by the API and the client.

export const LIKE_MESSAGES = {
  ownEpisode: 'Автор не може вподобати власний епізод',
  purchaseRequired: 'Вподобати можна лише доступний вам епізод. Спершу придбайте його',
} as const

/**
 * What the reader page offers this viewer for liking an episode:
 * - 'open': the viewer may like it (a guest is sent to the login first);
 * - 'own_episode': the viewer is the author of the comic, who cannot like it;
 * - 'unavailable': a moderator (not a reader, ТЗ 4.1.2-23), or the episode is locked for the viewer. Only the count shows.
 */
export type LikeAccess = 'open' | 'own_episode' | 'unavailable'

/** The answer of liking and of removing a like: both numbers are current. */
export interface LikeResponse {
  liked: boolean
  likesCount: number
}
