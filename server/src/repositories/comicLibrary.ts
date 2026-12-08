// All SQL for the reader's library (reader_comic.in_library and the bought episodes). Part of the comic repository.
//
// A row of reader_comic also holds the reader's rating, so leaving the library never deletes it.
import type { Queryable } from '../db/transaction.js'

export interface LibraryRules {
  /** The visibility rule of the catalog, for a table alias "c". Contains no user input. */
  comicIsPublic: string
  /** Approved, and its publication time has come; for a table alias. Contains no user input. */
  released: (episode: string) => string
}

export interface PurchaseRow {
  comicId: number
  comicTitle: string
  number: number
  title: string
  previewKey: string | null
  purchasedAt: Date
}

export function createLibraryQueries(db: Queryable, { comicIsPublic, released }: LibraryRules) {
  // What a reader bought and may still read. Hidden comics and episodes stay: buyers keep access (ТЗ 4.1.3-15).
  const bought = `
    FROM reader_episode rp
    JOIN episode e ON e.id = rp.episode_id
    JOIN comic c ON c.id = e.comic_id
   WHERE rp.user_id = $1 AND rp.purchased_at IS NOT NULL AND c.status = 'published' AND ${released('e')}`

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

    /** One page of the bought episodes, the latest purchase first, with the total (null if the page is empty). */
    async findPurchasePage(
      userId: number,
      limit: number,
      offset: number,
    ): Promise<{ rows: PurchaseRow[]; total: number | null }> {
      const result = await db.query<PurchaseRow & { total: number }>(
        `SELECT c.id AS "comicId", c.title AS "comicTitle", e.number, e.title, e.preview_url AS "previewKey",
                rp.purchased_at AS "purchasedAt", count(*) OVER()::int AS total
           ${bought}
          ORDER BY rp.purchased_at DESC, e.id DESC
          LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      )
      return { rows: result.rows, total: result.rows[0]?.total ?? null }
    },

    async countPurchases(userId: number): Promise<number> {
      const result = await db.query<{ total: number }>(`SELECT count(*)::int AS total ${bought}`, [userId])
      return result.rows[0]?.total ?? 0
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
