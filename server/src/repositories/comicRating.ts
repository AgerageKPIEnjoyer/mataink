// All SQL for the rating of a comic (reader_comic.rating). Part of the comic repository.
//
// A row of reader_comic also holds the library flag (in_library, added_at). Rating never touches those columns, and the
// library never touches the rating, so the row is created by whichever comes first and is never deleted here.
import type { RatingResponse } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'

/** The average shown everywhere (cards, comic page, rating answers), for a table alias "rc". One decimal place. */
export const AVERAGE_RATING_SQL = 'round(avg(rc.rating)::numeric, 1)::float8'

export interface RatingRules {
  /** The visibility rule of the catalog, for a table alias "c". Contains no user input. */
  comicIsPublic: string
}

export function createRatingQueries(db: Queryable, { comicIsPublic }: RatingRules) {
  return {
    /**
     * The owner of a comic that is published and not hidden; null for anything else (missing, draft, hidden). The
     * service uses it to tell "no such comic" (404) from "your own comic" (403).
     */
    async findPublicComicOwner(comicId: number): Promise<number | null> {
      const result = await db.query<{ ownerId: number }>(
        `SELECT c.owner_id AS "ownerId" FROM comic c WHERE c.id = $1 AND ${comicIsPublic}`,
        [comicId],
      )
      return result.rows[0]?.ownerId ?? null
    },

    /**
     * Sets or changes the rating. One statement, so two requests of the same reader end with exactly one row. The
     * conditions are repeated here: the comic may have been hidden since it was looked up. False when nothing was
     * written.
     */
    async setRating(userId: number, comicId: number, rating: number): Promise<boolean> {
      const result = await db.query(
        `INSERT INTO reader_comic (user_id, comic_id, rating)
         SELECT $1::int, c.id, $3::smallint FROM comic c
          WHERE c.id = $2 AND ${comicIsPublic} AND c.owner_id <> $1::int
         ON CONFLICT (user_id, comic_id) DO UPDATE SET rating = EXCLUDED.rating`,
        [userId, comicId, rating],
      )
      return result.rowCount === 1
    },

    /** Removes the rating and keeps the row (the library flag lives in it). False when the reader has no row. */
    async clearRating(userId: number, comicId: number): Promise<boolean> {
      const result = await db.query('UPDATE reader_comic SET rating = NULL WHERE user_id = $1 AND comic_id = $2', [
        userId,
        comicId,
      ])
      return result.rowCount === 1
    },

    async findOwnRating(userId: number, comicId: number): Promise<number | null> {
      const result = await db.query<{ rating: number | null }>(
        'SELECT rating::int AS rating FROM reader_comic WHERE user_id = $1 AND comic_id = $2',
        [userId, comicId],
      )
      return result.rows[0]?.rating ?? null
    },

    /** The reader's own rating and the current average and count of the comic. */
    async findRatingSummary(userId: number | null, comicId: number): Promise<RatingResponse> {
      const result = await db.query<RatingResponse>(
        `SELECT (SELECT mine.rating FROM reader_comic mine WHERE mine.user_id = $1::int AND mine.comic_id = $2)::int AS "myRating",
                ${AVERAGE_RATING_SQL} AS "averageRating",
                count(rc.rating)::int AS "ratingsCount"
           FROM reader_comic rc
          WHERE rc.comic_id = $2`,
        [userId, comicId],
      )
      return result.rows[0] ?? { myRating: null, averageRating: null, ratingsCount: 0 }
    },
  }
}
