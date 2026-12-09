// All SQL for the likes of episodes (reader_episode.is_liked). Part of the comic repository.
//
// A row of reader_episode also holds the purchase (purchased_at, price_paid), the reading position and the time of the
// last counted view. Liking never touches those columns, and they never touch the like, so the row is created by
// whichever comes first and is never deleted here. A like is counted for the episode while is_liked is true.
import type { LikeResponse } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'

export interface LikeRules {
  /** Approved, and its publication time has come; for a table alias. Contains no user input. */
  released: (episode: string) => string
  /** The user bought the episode; for an episode alias and a user expression. Contains no user input. */
  purchasedBy: (episode: string, user: string) => string
}

/** The number of likes of an episode, for an episode alias. Counted live: there is no stored counter. */
export const likesCountSql = (episode: string): string =>
  `(SELECT count(*)::int FROM reader_episode lk WHERE lk.episode_id = ${episode}.id AND lk.is_liked)`

/** The user likes the episode, for an episode alias and a user expression (null for a guest: false). */
export const likedBySql = (episode: string, user: string): string =>
  `EXISTS (SELECT 1 FROM reader_episode lm WHERE lm.user_id = ${user} AND lm.episode_id = ${episode}.id AND lm.is_liked)`

export function createLikeQueries(db: Queryable, { released, purchasedBy }: LikeRules) {
  return {
    /** The id of an episode by its place, whatever its state; null when there is no such episode. */
    async findEpisodeId(comicId: number, number: number): Promise<number | null> {
      const result = await db.query<{ id: number }>('SELECT id FROM episode WHERE comic_id = $1 AND number = $2', [
        comicId,
        number,
      ])
      return result.rows[0]?.id ?? null
    },

    /**
     * Likes the episode. One statement, so two requests of the same reader end with one row, and the conditions are
     * checked in the same snapshot as the write: the episode is released, its comic is published, and the reader may
     * see it (not hidden, or bought) and may read it (free, or bought). Not the author's own. False when nothing was
     * written. The purchase columns of an existing row are left as they are.
     */
    async like(userId: number, episodeId: number): Promise<boolean> {
      const result = await db.query(
        `INSERT INTO reader_episode (user_id, episode_id, is_liked)
         SELECT $1::int, e.id, true
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
          WHERE e.id = $2
            AND c.status = 'published' AND c.owner_id <> $1::int
            AND ${released('e')}
            AND (e.access_type = 'free' OR ${purchasedBy('e', '$1::int')})
            AND ((NOT e.is_hidden AND NOT c.is_hidden) OR ${purchasedBy('e', '$1::int')})
         ON CONFLICT (user_id, episode_id) DO UPDATE SET is_liked = true, updated_at = now()`,
        [userId, episodeId],
      )
      return result.rowCount === 1
    },

    /** Removes the like and keeps the row. False when the reader has no row for this episode. */
    async unlike(userId: number, episodeId: number): Promise<boolean> {
      const result = await db.query(
        'UPDATE reader_episode SET is_liked = false, updated_at = now() WHERE user_id = $1 AND episode_id = $2',
        [userId, episodeId],
      )
      return result.rowCount === 1
    },

    async findLikeCount(episodeId: number): Promise<number> {
      const result = await db.query<{ count: number }>(`SELECT ${likesCountSql('e')} AS count FROM episode e WHERE e.id = $1`, [
        episodeId,
      ])
      return result.rows[0]?.count ?? 0
    },

    /** The numbers of an answer: whether the reader likes the episode now, and how many do. */
    async findLikeSummary(userId: number, episodeId: number): Promise<LikeResponse> {
      const result = await db.query<LikeResponse>(
        `SELECT ${likedBySql('e', '$1::int')} AS liked, ${likesCountSql('e')} AS "likesCount" FROM episode e WHERE e.id = $2`,
        [userId, episodeId],
      )
      return result.rows[0] ?? { liked: false, likesCount: 0 }
    },
  }
}
