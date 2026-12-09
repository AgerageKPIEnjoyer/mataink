// All SQL of the author cabinet: projects, episodes, their pages and the facts that decide delete, edit and submit.
// It is part of ComicRepository (see comicRepository.ts); the file is separate only because the repository is large.
//
// LOCK ORDER (keep it): for the author and moderation paths, a comic row is locked first and an episode row second,
// both FOR NO KEY UPDATE. That mode is enough to serialize authors, moderators and the publication job, and, unlike
// FOR UPDATE, it does not block the foreign-key check of a purchase that inserts into reader_episode. Page, preview
// and price edits lock only the episode row. A purchase locks users first and the author_profile credit last
// (transactionService.ts); the two paths never wait for each other's locks in the opposite order.
// A verdict (comicModeration.ts) locks comic then episode and afterwards only inserts the audit and notification
// rows; their foreign keys can wait for a purchase of the author, which never waits for a comic or episode lock.
import type { ComicCreditDto, EpisodeAccess, EpisodeStatus, GenreDto } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'

// --- Constant fragments (no user input; every value is a query parameter) --------------------------------------

/** Anyone bought the episode, or a moderator ruled on it: it can then only be hidden, never deleted. */
const episodeHasHistory = (e: string) => `(
  EXISTS (SELECT 1 FROM reader_episode rp WHERE rp.episode_id = ${e}.id AND rp.purchased_at IS NOT NULL)
  OR EXISTS (SELECT 1 FROM fin_transaction ft WHERE ft.episode_id = ${e}.id)
  OR EXISTS (SELECT 1 FROM moderation_audit ma WHERE ma.episode_id = ${e}.id))`

const comicHasHistory = (c: string) => `(
  EXISTS (SELECT 1 FROM moderation_audit ma WHERE ma.comic_id = ${c}.id)
  OR EXISTS (SELECT 1 FROM episode he JOIN reader_episode rp ON rp.episode_id = he.id
              WHERE he.comic_id = ${c}.id AND rp.purchased_at IS NOT NULL)
  OR EXISTS (SELECT 1 FROM episode he JOIN fin_transaction ft ON ft.episode_id = he.id WHERE he.comic_id = ${c}.id))`

/** The moderator's last word on a returned or rejected episode. */
const LAST_VERDICT_JOIN = `
  LEFT JOIN LATERAL (
        SELECT ma.action, ma.comment, ma.created_at
          FROM moderation_audit ma
         WHERE ma.episode_id = e.id AND ma.action IN ('returned', 'rejected')
         ORDER BY ma.id DESC LIMIT 1
  ) v ON e.status IN ('returned', 'rejected')`

const VERDICT_COLUMNS = `v.action AS "verdictAction", v.comment AS "verdictComment", v.created_at AS "verdictAt"`

// --- Row types ---------------------------------------------------------------------------------------------------

export type ComicStatusValue = 'draft' | 'published'

export interface OwnComicRow {
  id: number
  title: string
  status: ComicStatusValue
  coverKey: string | null
  /** A draft whose episodes are not on moderation. */
  editable: boolean
  willHide: boolean
}

interface VerdictColumns {
  verdictAction: 'returned' | 'rejected' | null
  verdictComment: string | null
  verdictAt: Date | null
}

export interface OwnEpisodeListRow extends VerdictColumns {
  id: number
  comicId: number
  number: number
  title: string
  status: EpisodeStatus
  access: EpisodeAccess
  price: number | null
  publishAt: Date | null
  previewKey: string | null
  viewsCount: number
  pageCount: number
  willHide: boolean
}

/** An episode the author removed from the cabinet; kept only because it was bought or ruled on. */
export interface OwnHiddenEpisodeRow {
  id: number
  comicId: number
  number: number
  title: string
  status: EpisodeStatus
}

export interface OwnComicDetailRow {
  id: number
  title: string
  synopsis: string
  status: ComicStatusValue
  coverKey: string | null
  genres: GenreDto[]
  credits: ComicCreditDto[]
  editable: boolean
}

export interface LockedComicRow {
  id: number
  title: string
  synopsis: string
  status: ComicStatusValue
  coverKey: string | null
}

/** An episode with the facts of its project that decide whether it can be submitted. */
export interface OwnEpisodeRow extends VerdictColumns {
  id: number
  comicId: number
  comicTitle: string
  comicStatus: ComicStatusValue
  comicCoverKey: string | null
  comicSynopsis: string
  genreCount: number
  creditCount: number
  number: number
  title: string
  status: EpisodeStatus
  access: EpisodeAccess
  price: number | null
  publishAt: Date | null
  previewKey: string | null
  pageCount: number
}

export interface PageRow {
  id: number
  pageNumber: number
  storageKey: string
}

export interface EpisodeFieldValues {
  title: string
  access: EpisodeAccess
  price: number | null
  publishAt: string | null
}

export interface ComicTextValues {
  title: string
  synopsis: string
}

export interface CreditValues {
  name: string
  role: string
}

const OWN_EPISODE_COLUMNS = `
  e.id, e.comic_id AS "comicId", c.title AS "comicTitle", c.status AS "comicStatus", c.cover_url AS "comicCoverKey",
  c.synopsis AS "comicSynopsis",
  (SELECT count(*)::int FROM comic_genre cg WHERE cg.comic_id = c.id) AS "genreCount",
  (SELECT count(*)::int FROM comic_credit cc WHERE cc.comic_id = c.id) AS "creditCount",
  e.number, e.title, e.status, e.access_type AS access, e.price, e.publish_at AS "publishAt",
  e.preview_url AS "previewKey",
  (SELECT count(*)::int FROM episode_page ep WHERE ep.episode_id = e.id) AS "pageCount",
  ${VERDICT_COLUMNS}`

export function createAuthoringQueries(db: Queryable) {
  async function deleteAllPages(episodeId: number, tx: Queryable): Promise<string[]> {
    const result = await tx.query<{ key: string }>(
      'DELETE FROM episode_page WHERE episode_id = $1 RETURNING storage_key AS key',
      [episodeId],
    )
    return result.rows.map((row) => row.key)
  }

  return {
    // --- Reading ---------------------------------------------------------------------------------------------

    /** How many of these ids are genres of the handbook. */
    async countGenres(ids: number[]): Promise<number> {
      const result = await db.query<{ total: number }>('SELECT count(*)::int AS total FROM genre WHERE id = ANY($1::int[])', [
        ids,
      ])
      return result.rows[0]!.total
    },

    /** Comics of the author that are not hidden, newest first. */
    /** Over every work of the author, hidden ones included (ТЗ 4.1.2-13). A reader with two of them counts once. */
    async authorStats(ownerId: number): Promise<{ libraryUsers: number; totalViews: number }> {
      const result = await db.query<{ libraryUsers: number; totalViews: number }>(
        `SELECT (SELECT count(DISTINCT rc.user_id)::int
                   FROM reader_comic rc
                   JOIN comic c ON c.id = rc.comic_id
                  WHERE c.owner_id = $1 AND rc.in_library) AS "libraryUsers",
                (SELECT coalesce(sum(e.views_count), 0)::float8
                   FROM episode e
                   JOIN comic c ON c.id = e.comic_id
                  WHERE c.owner_id = $1) AS "totalViews"`,
        [ownerId],
      )
      return result.rows[0]!
    },

    async listOwnComics(ownerId: number): Promise<OwnComicRow[]> {
      const result = await db.query<OwnComicRow>(
        `SELECT c.id, c.title, c.status, c.cover_url AS "coverKey",
                (c.status = 'draft'
                 AND NOT EXISTS (SELECT 1 FROM episode oe WHERE oe.comic_id = c.id AND oe.status = 'on_moderation')) AS editable,
                ${comicHasHistory('c')} AS "willHide"
           FROM comic c
          WHERE c.owner_id = $1 AND NOT c.is_hidden
          ORDER BY c.created_at DESC, c.id DESC`,
        [ownerId],
      )
      return result.rows
    },

    /** Episodes of all the author's comics that are not hidden, in the order of the cabinet. */
    async listOwnEpisodes(ownerId: number): Promise<OwnEpisodeListRow[]> {
      const result = await db.query<OwnEpisodeListRow>(
        `SELECT e.id, e.comic_id AS "comicId", e.number, e.title, e.status, e.access_type AS access, e.price,
                e.publish_at AS "publishAt", e.preview_url AS "previewKey", e.views_count AS "viewsCount",
                (SELECT count(*)::int FROM episode_page ep WHERE ep.episode_id = e.id) AS "pageCount",
                ${episodeHasHistory('e')} AS "willHide",
                ${VERDICT_COLUMNS}
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
           ${LAST_VERDICT_JOIN}
          WHERE c.owner_id = $1 AND NOT c.is_hidden AND NOT e.is_hidden
          ORDER BY e.comic_id, e.number`,
        [ownerId],
      )
      return result.rows
    },

    /** Episodes the author hid by deleting them, of the comics that are still listed, in the order of the cabinet. */
    async listOwnHiddenEpisodes(ownerId: number): Promise<OwnHiddenEpisodeRow[]> {
      const result = await db.query<OwnHiddenEpisodeRow>(
        `SELECT e.id, e.comic_id AS "comicId", e.number, e.title, e.status
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
          WHERE c.owner_id = $1 AND NOT c.is_hidden AND e.is_hidden
          ORDER BY e.comic_id, e.number`,
        [ownerId],
      )
      return result.rows
    },

    async findOwnComic(ownerId: number, comicId: number, tx: Queryable = db): Promise<OwnComicDetailRow | null> {
      const result = await tx.query<OwnComicDetailRow>(
        `SELECT c.id, c.title, c.synopsis, c.status, c.cover_url AS "coverKey",
                COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.id)
                            FROM comic_genre cg JOIN genre g ON g.id = cg.genre_id
                           WHERE cg.comic_id = c.id), '[]'::json) AS genres,
                COALESCE((SELECT json_agg(json_build_object('name', cr.person_name, 'role', cr.credit_role) ORDER BY cr.id)
                            FROM comic_credit cr WHERE cr.comic_id = c.id), '[]'::json) AS credits,
                (c.status = 'draft'
                 AND NOT EXISTS (SELECT 1 FROM episode oe WHERE oe.comic_id = c.id AND oe.status = 'on_moderation')) AS editable
           FROM comic c
          WHERE c.id = $1 AND c.owner_id = $2 AND NOT c.is_hidden`,
        [comicId, ownerId],
      )
      return result.rows[0] ?? null
    },

    async findOwnEpisode(ownerId: number, episodeId: number, tx: Queryable = db): Promise<OwnEpisodeRow | null> {
      const result = await tx.query<OwnEpisodeRow>(
        `SELECT ${OWN_EPISODE_COLUMNS}
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
           ${LAST_VERDICT_JOIN}
          WHERE e.id = $1 AND c.owner_id = $2 AND NOT c.is_hidden AND NOT e.is_hidden`,
        [episodeId, ownerId],
      )
      return result.rows[0] ?? null
    },

    async listPages(episodeId: number, tx: Queryable = db): Promise<PageRow[]> {
      const result = await tx.query<PageRow>(
        `SELECT id, page_number AS "pageNumber", storage_key AS "storageKey"
           FROM episode_page WHERE episode_id = $1 ORDER BY page_number`,
        [episodeId],
      )
      return result.rows
    },

    // --- Locks -----------------------------------------------------------------------------------------------

    /** The author's comic, locked until the transaction ends; null when it is not theirs or is hidden. */
    async lockOwnComic(ownerId: number, comicId: number, tx: Queryable): Promise<LockedComicRow | null> {
      const result = await tx.query<LockedComicRow>(
        `SELECT id, title, synopsis, status, cover_url AS "coverKey"
           FROM comic
          WHERE id = $1 AND owner_id = $2 AND NOT is_hidden
            FOR NO KEY UPDATE`,
        [comicId, ownerId],
      )
      return result.rows[0] ?? null
    },

    /**
     * The author's episode, locked until the transaction ends (null when it is not theirs or is hidden). With
     * `withComic` its comic is locked first, as the lock order requires.
     */
    async lockOwnEpisode(
      ownerId: number,
      episodeId: number,
      tx: Queryable,
      withComic: boolean,
    ): Promise<{ id: number; comicId: number; status: EpisodeStatus } | null> {
      if (withComic) {
        const owner = await tx.query<{ comicId: number }>(
          `SELECT e.comic_id AS "comicId" FROM episode e JOIN comic c ON c.id = e.comic_id
            WHERE e.id = $1 AND c.owner_id = $2`,
          [episodeId, ownerId],
        )
        const comicId = owner.rows[0]?.comicId
        if (comicId === undefined) {
          return null
        }
        await tx.query('SELECT 1 FROM comic WHERE id = $1 FOR NO KEY UPDATE', [comicId])
      }
      const result = await tx.query<{ id: number; comicId: number; status: EpisodeStatus }>(
        `SELECT e.id, e.comic_id AS "comicId", e.status
           FROM episode e JOIN comic c ON c.id = e.comic_id
          WHERE e.id = $1 AND c.owner_id = $2 AND NOT c.is_hidden AND NOT e.is_hidden
            FOR NO KEY UPDATE OF e`,
        [episodeId, ownerId],
      )
      return result.rows[0] ?? null
    },

    /**
     * A HIDDEN episode of the author, locked (its comic first, as the lock order requires); null when it is not theirs,
     * is not hidden, or its comic is hidden too (the comic would have to come back first, and it cannot).
     */
    async lockOwnHiddenEpisode(
      ownerId: number,
      episodeId: number,
      tx: Queryable,
    ): Promise<{ id: number; comicId: number; status: EpisodeStatus } | null> {
      const owner = await tx.query<{ comicId: number }>(
        `SELECT e.comic_id AS "comicId" FROM episode e JOIN comic c ON c.id = e.comic_id
          WHERE e.id = $1 AND c.owner_id = $2 AND NOT c.is_hidden`,
        [episodeId, ownerId],
      )
      const comicId = owner.rows[0]?.comicId
      if (comicId === undefined) {
        return null
      }
      await tx.query('SELECT 1 FROM comic WHERE id = $1 FOR NO KEY UPDATE', [comicId])
      const result = await tx.query<{ id: number; comicId: number; status: EpisodeStatus }>(
        `SELECT e.id, e.comic_id AS "comicId", e.status
           FROM episode e JOIN comic c ON c.id = e.comic_id
          WHERE e.id = $1 AND c.owner_id = $2 AND NOT c.is_hidden AND e.is_hidden
            FOR NO KEY UPDATE OF e`,
        [episodeId, ownerId],
      )
      return result.rows[0] ?? null
    },

    async hasEpisodeOnModeration(comicId: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query<{ found: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM episode WHERE comic_id = $1 AND status = 'on_moderation') AS found",
        [comicId],
      )
      return result.rows[0]!.found
    },

    // --- Projects --------------------------------------------------------------------------------------------

    async insertComic(ownerId: number, text: ComicTextValues, coverKey: string, tx: Queryable): Promise<number> {
      const result = await tx.query<{ id: number }>(
        'INSERT INTO comic (owner_id, title, synopsis, cover_url) VALUES ($1, $2, $3, $4) RETURNING id',
        [ownerId, text.title, text.synopsis, coverKey],
      )
      return result.rows[0]!.id
    },

    /** A new cover is stored only when a key is given. Returns the key that was replaced, if any. */
    async updateComic(comicId: number, text: ComicTextValues, coverKey: string | null, tx: Queryable): Promise<string | null> {
      const result = await tx.query<{ oldKey: string | null }>(
        `UPDATE comic c
            SET title = $2, synopsis = $3, cover_url = COALESCE($4::text, c.cover_url)
           FROM (SELECT cover_url FROM comic WHERE id = $1) previous
          WHERE c.id = $1
        RETURNING CASE WHEN $4::text IS NULL THEN NULL ELSE previous.cover_url END AS "oldKey"`,
        [comicId, text.title, text.synopsis, coverKey],
      )
      return result.rows[0]?.oldKey ?? null
    },

    async replaceGenres(comicId: number, genreIds: number[], tx: Queryable): Promise<void> {
      await tx.query('DELETE FROM comic_genre WHERE comic_id = $1', [comicId])
      await tx.query('INSERT INTO comic_genre (comic_id, genre_id) SELECT $1, unnest($2::int[])', [comicId, genreIds])
    },

    async replaceCredits(comicId: number, credits: CreditValues[], tx: Queryable): Promise<void> {
      await tx.query('DELETE FROM comic_credit WHERE comic_id = $1', [comicId])
      await tx.query(
        `INSERT INTO comic_credit (comic_id, person_name, credit_role)
         SELECT $1, t.name, t.role
           FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS t(name, role, position)
          ORDER BY t.position`,
        [comicId, credits.map((credit) => credit.name), credits.map((credit) => credit.role)],
      )
    },

    // --- Episodes --------------------------------------------------------------------------------------------

    /** The number is the highest one of the comic plus one, including hidden episodes. Call it under the comic lock. */
    async insertEpisode(comicId: number, fields: EpisodeFieldValues, tx: Queryable): Promise<{ id: number; number: number }> {
      const result = await tx.query<{ id: number; number: number }>(
        `INSERT INTO episode (comic_id, number, title, access_type, price, publish_at)
         SELECT $1::int, COALESCE(MAX(number), 0) + 1, $2::text, $3::text, $4::smallint, $5::timestamptz
           FROM episode WHERE comic_id = $1
         RETURNING id, number`,
        [comicId, fields.title, fields.access, fields.price, fields.publishAt],
      )
      return result.rows[0]!
    },

    async updateEpisode(episodeId: number, fields: EpisodeFieldValues, tx: Queryable): Promise<void> {
      await tx.query(
        `UPDATE episode
            SET title = $2, access_type = $3, price = $4, publish_at = $5::timestamptz
          WHERE id = $1`,
        [episodeId, fields.title, fields.access, fields.price, fields.publishAt],
      )
    },

    /** Stores the new preview key; returns the key that was replaced. */
    async setEpisodePreview(episodeId: number, key: string, tx: Queryable): Promise<string | null> {
      const result = await tx.query<{ oldKey: string | null }>(
        `UPDATE episode e SET preview_url = $2
           FROM (SELECT preview_url FROM episode WHERE id = $1) previous
          WHERE e.id = $1
        RETURNING previous.preview_url AS "oldKey"`,
        [episodeId, key],
      )
      return result.rows[0]?.oldKey ?? null
    },

    /** draft or returned -> on_moderation. False when the episode was not in one of those states. */
    async submitEpisode(episodeId: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query(
        `UPDATE episode SET status = 'on_moderation'
          WHERE id = $1 AND status IN ('draft', 'returned')`,
        [episodeId],
      )
      return result.rowCount === 1
    },

    // --- Pages -----------------------------------------------------------------------------------------------

    /** Adds the page after the last one. Call it under the episode lock, after checking the number of pages. */
    async appendPage(episodeId: number, key: string, tx: Queryable): Promise<PageRow> {
      const result = await tx.query<PageRow>(
        `INSERT INTO episode_page (episode_id, page_number, storage_key)
         SELECT $1::int, COALESCE(MAX(page_number), 0) + 1, $2::text FROM episode_page WHERE episode_id = $1
         RETURNING id, page_number AS "pageNumber", storage_key AS "storageKey"`,
        [episodeId, key],
      )
      return result.rows[0]!
    },

    /** Removes one page and renumbers the rest without gaps. Returns its key, or null when there is no such page. */
    async deletePage(episodeId: number, pageId: number, tx: Queryable): Promise<string | null> {
      const result = await tx.query<{ key: string; pageNumber: number }>(
        `DELETE FROM episode_page WHERE id = $1 AND episode_id = $2
         RETURNING storage_key AS key, page_number AS "pageNumber"`,
        [pageId, episodeId],
      )
      const removed = result.rows[0]
      if (!removed) {
        return null
      }
      // (episode_id, page_number) is unique and not deferrable, so the pages are first moved far away and then back.
      await tx.query('UPDATE episode_page SET page_number = page_number + 1000 WHERE episode_id = $1 AND page_number > $2', [
        episodeId,
        removed.pageNumber,
      ])
      await tx.query('UPDATE episode_page SET page_number = page_number - 1001 WHERE episode_id = $1 AND page_number > 1000', [
        episodeId,
      ])
      return removed.key
    },

    deleteAllPages,

    /** All pages are replaced by these keys, in this order. Returns the keys that were replaced. */
    async replacePages(episodeId: number, keys: string[], tx: Queryable): Promise<string[]> {
      const old = await deleteAllPages(episodeId, tx)
      await tx.query(
        `INSERT INTO episode_page (episode_id, page_number, storage_key)
         SELECT $1, t.position::int, t.key FROM unnest($2::text[]) WITH ORDINALITY AS t(key, position)`,
        [episodeId, keys],
      )
      return old
    },

    // --- Delete and hide -------------------------------------------------------------------------------------

    async episodeHasHistory(episodeId: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query<{ found: boolean }>(
        `SELECT ${episodeHasHistory('e')} AS found FROM episode e WHERE e.id = $1`,
        [episodeId],
      )
      return result.rows[0]?.found ?? false
    },

    async comicHasHistory(comicId: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query<{ found: boolean }>(
        `SELECT ${comicHasHistory('c')} AS found FROM comic c WHERE c.id = $1`,
        [comicId],
      )
      return result.rows[0]?.found ?? false
    },

    /** Keys of the objects of an episode (preview and pages), to be removed after its rows are deleted. */
    async listEpisodeKeys(episodeId: number, tx: Queryable): Promise<string[]> {
      const result = await tx.query<{ key: string }>(
        `SELECT preview_url AS key FROM episode WHERE id = $1 AND preview_url IS NOT NULL
         UNION SELECT storage_key FROM episode_page WHERE episode_id = $1`,
        [episodeId],
      )
      return result.rows.map((row) => row.key)
    },

    /** Keys of the objects of a comic: its cover and everything of its episodes. */
    async listComicKeys(comicId: number, tx: Queryable): Promise<string[]> {
      const result = await tx.query<{ key: string }>(
        `SELECT cover_url AS key FROM comic WHERE id = $1 AND cover_url IS NOT NULL
         UNION SELECT preview_url FROM episode WHERE comic_id = $1 AND preview_url IS NOT NULL
         UNION SELECT p.storage_key FROM episode_page p JOIN episode e ON e.id = p.episode_id WHERE e.comic_id = $1`,
        [comicId],
      )
      return result.rows.map((row) => row.key)
    },

    async deleteEpisode(episodeId: number, tx: Queryable): Promise<void> {
      await tx.query('DELETE FROM episode WHERE id = $1', [episodeId])
    },

    async hideEpisode(episodeId: number, tx: Queryable): Promise<void> {
      await tx.query('UPDATE episode SET is_hidden = true WHERE id = $1', [episodeId])
    },

    async unhideEpisode(episodeId: number, tx: Queryable): Promise<void> {
      await tx.query('UPDATE episode SET is_hidden = false WHERE id = $1', [episodeId])
    },

    async deleteComic(comicId: number, tx: Queryable): Promise<void> {
      await tx.query('DELETE FROM comic WHERE id = $1', [comicId])
    },

    async hideComic(comicId: number, tx: Queryable): Promise<void> {
      await tx.query('UPDATE comic SET is_hidden = true WHERE id = $1', [comicId])
    },

    /**
     * The keys that no row refers to any more. Run it after the rows were deleted: the development data shares page
     * objects between episodes, so an object is removed only when nothing else needs it.
     */
    async findUnreferencedKeys(keys: string[]): Promise<string[]> {
      if (keys.length === 0) {
        return []
      }
      const result = await db.query<{ key: string }>(
        `SELECT k.key FROM unnest($1::text[]) AS k(key)
          WHERE NOT EXISTS (SELECT 1 FROM comic c WHERE c.cover_url = k.key)
            AND NOT EXISTS (SELECT 1 FROM episode e WHERE e.preview_url = k.key)
            AND NOT EXISTS (SELECT 1 FROM episode_page p WHERE p.storage_key = k.key)
            AND NOT EXISTS (SELECT 1 FROM revision r WHERE r.image_url = k.key)
            AND NOT EXISTS (SELECT 1 FROM revision_page rp WHERE rp.storage_key = k.key)
            AND NOT EXISTS (SELECT 1 FROM users u WHERE u.avatar_url = k.key)`,
        [keys],
      )
      return result.rows.map((row) => row.key)
    },
  }
}
