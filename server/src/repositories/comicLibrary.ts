// All SQL for the reader's library (reader_comic.in_library). Part of the comic repository.
//
// A row of reader_comic also holds the reader's rating, so leaving the library never deletes it.
import type { Queryable } from '../db/transaction.js'

export interface LibraryRules {
  /** The visibility rule of the catalog, for a table alias "c". Contains no user input. */
  comicIsPublic: string
}

export function createLibraryQueries(db: Queryable, { comicIsPublic }: LibraryRules) {
  return {
    /** False when there is no such public comic. Adding again keeps the time of the first addition. */
    async addToLibrary(userId: number, comicId: number): Promise<boolean> {
      const result = await db.query(
        `INSERT INTO reader_comic (user_id, comic_id, in_library, added_at)
         SELECT $1::int, c.id, true, now() FROM comic c WHERE c.id = $2 AND ${comicIsPublic}
         ON CONFLICT (user_id, comic_id) DO UPDATE
            SET in_library = true,
                added_at = CASE WHEN reader_comic.in_library THEN reader_comic.added_at ELSE now() END`,
        [userId, comicId],
      )
      return result.rowCount === 1
    },

    /** False when the reader never had anything to do with this comic. */
    async removeFromLibrary(userId: number, comicId: number): Promise<boolean> {
      const result = await db.query(
        'UPDATE reader_comic SET in_library = false, added_at = NULL WHERE user_id = $1 AND comic_id = $2',
        [userId, comicId],
      )
      return result.rowCount === 1
    },

    async isPublicComic(comicId: number): Promise<boolean> {
      const result = await db.query(`SELECT 1 FROM comic c WHERE c.id = $1 AND ${comicIsPublic}`, [comicId])
      return result.rows.length > 0
    },

    async isInLibrary(userId: number, comicId: number): Promise<boolean> {
      const result = await db.query(
        'SELECT 1 FROM reader_comic WHERE user_id = $1 AND comic_id = $2 AND in_library',
        [userId, comicId],
      )
      return result.rows.length > 0
    },

    /**
     * Ids of one page of the library, the latest addition first, with the total (null if the page is empty). A comic
     * that is no longer public is left out of both; its row stays.
     */
    async findLibraryPage(userId: number, limit: number, offset: number): Promise<{ ids: number[]; total: number | null }> {
      const result = await db.query<{ id: number; total: number }>(
        `SELECT c.id, count(*) OVER()::int AS total
           FROM reader_comic rc
           JOIN comic c ON c.id = rc.comic_id
          WHERE rc.user_id = $1 AND rc.in_library AND ${comicIsPublic}
          ORDER BY rc.added_at DESC NULLS LAST, c.id DESC
          LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      )
      return { ids: result.rows.map((row) => row.id), total: result.rows[0]?.total ?? null }
    },

    /** Used when a page past the end is requested, so that the total is still correct. */
    async countLibrary(userId: number): Promise<number> {
      const result = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total
           FROM reader_comic rc
           JOIN comic c ON c.id = rc.comic_id
          WHERE rc.user_id = $1 AND rc.in_library AND ${comicIsPublic}`,
        [userId],
      )
      return result.rows[0]?.total ?? 0
    },
  }
}
