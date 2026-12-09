// All SQL for the catalog: comics, genres, episodes, view counting and (comicLibrary.ts) the reader's library.
//
// Visibility rules are defined once, as constant SQL fragments at the top of this file. The fragments contain no
// user input: every value (ids, text, page numbers) is passed as a query parameter.
import type { ComicCreditDto, EpisodeAccess, GenreDto } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'
import { createAuthoringQueries } from './comicAuthoring.js'
import { createLibraryQueries } from './comicLibrary.js'
import { createModerationQueries } from './comicModeration.js'
import { createLikeQueries, likedBySql, likesCountSql } from './comicLike.js'
import { AVERAGE_RATING_SQL, createRatingQueries } from './comicRating.js'

// --- Visibility rules ------------------------------------------------------------------------------------------

/** A comic is shown in the catalog when it is published and not hidden. */
const COMIC_IS_PUBLIC = `c.status = 'published' AND NOT c.is_hidden`

/** An episode has been approved and its publication time (if any) has come. */
const released = (episode: string) =>
  `${episode}.status IN ('approved', 'published') AND (${episode}.publish_at IS NULL OR ${episode}.publish_at <= now())`

/** An episode shown to everybody. */
const isPublicEpisode = (episode: string) => `${released(episode)} AND NOT ${episode}.is_hidden`

const purchasedBy = (episode: string, user: string) =>
  `EXISTS (SELECT 1 FROM reader_episode rp WHERE rp.user_id = ${user} AND rp.episode_id = ${episode}.id AND rp.purchased_at IS NOT NULL)`

/**
 * An episode the user may see. In mode 'full' that is every public episode, and a hidden one only for its buyer.
 * In mode 'purchased_only' (the comic itself is hidden) it is only what the user bought.
 */
const episodeVisibleTo = (episode: string, user: string, mode: string) =>
  `(${released(episode)} AND ((${mode} = 'full' AND (NOT ${episode}.is_hidden OR ${purchasedBy(episode, user)}))` +
  ` OR (${mode} = 'purchased_only' AND ${purchasedBy(episode, user)})))`

// Positional parameters used with the fragments above.
const USER = '$2::int'
const MODE = '$3::text'

/** 'full': a public comic. 'purchased_only': a hidden comic, seen only by someone who bought one of its episodes. */
export type ComicAccess = 'full' | 'purchased_only'

// --- Row types ---------------------------------------------------------------------------------------------------

export interface CatalogQuery {
  q: string | undefined
  genre: number | undefined
  sort: 'relevance' | 'newest' | 'popular'
  offset: number
  limit: number
}

export interface ComicListRow {
  id: number
  title: string
  coverUrl: string | null
  averageRating: number | null
  genres: GenreDto[]
  authors: string[]
}

export interface ComicDetailRow {
  id: number
  title: string
  synopsis: string
  coverUrl: string | null
  genres: GenreDto[]
  credits: ComicCreditDto[]
  averageRating: number | null
  ratingsCount: number
  viewsCount: number
  ownerId: number
  authorNickname: string
  authorAvatar: string | null
  authorBio: string | null
  authorSocialLinks: string | null
}

export interface EpisodeListRow {
  number: number
  title: string
  previewUrl: string | null
  publishedAt: Date
  likesCount: number
  liked: boolean
  access: EpisodeAccess
  price: number | null
  purchased: boolean
}

export interface EpisodeReadingRow {
  episodeId: number
  comicId: number
  comicTitle: string
  number: number
  title: string
  access: EpisodeAccess
  price: number | null
  purchased: boolean
  likesCount: number
  liked: boolean
  prevNumber: number | null
  nextNumber: number | null
  /** The author who owns the comic. */
  ownerId: number
  purchasesBlocked: boolean
  pageCount: number
  previewKey: string | null
}

export interface EpisodePageRow {
  pageNumber: number
  storageKey: string
}

// --- Repository --------------------------------------------------------------------------------------------------

// Shared by the page query and the count query. Parameters: $1 text (may be null), $2 genre id (may be null).
const CATALOG_FILTER = `
  ${COMIC_IS_PUBLIC}
  AND ($1::text IS NULL OR c.search_vector @@ websearch_to_tsquery('uk_en', $1::text))
  AND ($2::int IS NULL OR EXISTS (SELECT 1 FROM comic_genre cg WHERE cg.comic_id = c.id AND cg.genre_id = $2::int))`

export function createComicRepository(db: Queryable) {
  return {
    // Projects and episodes of the author cabinet: see comicAuthoring.ts.
    ...createAuthoringQueries(db),
    // Queue, verdicts and scheduled publication: see comicModeration.ts.
    ...createModerationQueries(db),
    // The reader's library: see comicLibrary.ts.
    ...createLibraryQueries(db, { comicIsPublic: COMIC_IS_PUBLIC, released }),
    // The rating of a comic: see comicRating.ts.
    ...createRatingQueries(db, { comicIsPublic: COMIC_IS_PUBLIC }),
    // The likes of episodes: see comicLike.ts.
    ...createLikeQueries(db, { released, purchasedBy }),

    async listGenres(): Promise<GenreDto[]> {
      const result = await db.query<GenreDto>('SELECT id, name FROM genre ORDER BY id')
      return result.rows
    },

    /** Ids of one page of comics in display order, with the total number of matches (null if the page is empty). */
    async findCatalogPage(query: CatalogQuery): Promise<{ ids: number[]; total: number | null }> {
      const result = await db.query<{ id: number; total: number }>(
        `SELECT c.id, count(*) OVER()::int AS total
           FROM comic c
           -- One aggregate over the episodes instead of one lookup per comic (about 5 times faster on 20,000 comics).
           -- The constant condition switches it off for the other sorts.
           LEFT JOIN (
                SELECT e.comic_id, sum(e.views_count) AS views
                  FROM episode e
                 WHERE $3::text = 'popular' AND ${isPublicEpisode('e')}
                 GROUP BY e.comic_id
           ) pop ON pop.comic_id = c.id
          WHERE ${CATALOG_FILTER}
          ORDER BY
                CASE WHEN $3::text = 'relevance'
                     THEN ts_rank(c.search_vector, websearch_to_tsquery('uk_en', $1::text)) END DESC NULLS LAST,
                CASE WHEN $3::text = 'popular' THEN pop.views END DESC NULLS LAST,
                c.created_at DESC, c.id DESC
          LIMIT $4 OFFSET $5`,
        [query.q ?? null, query.genre ?? null, query.sort, query.limit, query.offset],
      )
      return { ids: result.rows.map((row) => row.id), total: result.rows[0]?.total ?? null }
    },

    /** Used when a page past the end is requested, so that the total is still correct. */
    async countCatalog(q: string | undefined, genre: number | undefined): Promise<number> {
      const result = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM comic c WHERE ${CATALOG_FILTER}`,
        [q ?? null, genre ?? null],
      )
      return result.rows[0]?.total ?? 0
    },

    /** Card data for the given comics, in the order of the ids. */
    async findComicCards(ids: number[]): Promise<ComicListRow[]> {
      if (ids.length === 0) {
        return []
      }
      const result = await db.query<ComicListRow>(
        `SELECT c.id, c.title, c.cover_url AS "coverUrl",
                (SELECT ${AVERAGE_RATING_SQL} FROM reader_comic rc WHERE rc.comic_id = c.id) AS "averageRating",
                COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.id)
                            FROM comic_genre cg JOIN genre g ON g.id = cg.genre_id
                           WHERE cg.comic_id = c.id), '[]'::json) AS genres,
                COALESCE((SELECT json_agg(cr.person_name ORDER BY cr.id)
                            FROM comic_credit cr WHERE cr.comic_id = c.id), '[]'::json) AS authors
           FROM unnest($1::int[]) WITH ORDINALITY AS wanted(id, position)
           JOIN comic c ON c.id = wanted.id
          ORDER BY wanted.position`,
        [ids],
      )
      return result.rows
    },

    /** How the user may see this comic; null when it does not exist, is a draft, or is hidden from this user. */
    async findComicAccess(comicId: number, userId: number | null, tx: Queryable = db): Promise<ComicAccess | null> {
      const result = await tx.query<{ access: ComicAccess | null }>(
        `SELECT CASE
                    WHEN NOT c.is_hidden THEN 'full'
                    WHEN EXISTS (SELECT 1
                                   FROM episode e
                                   JOIN reader_episode rp ON rp.episode_id = e.id
                                  WHERE e.comic_id = c.id AND rp.user_id = $2::int AND rp.purchased_at IS NOT NULL)
                    THEN 'purchased_only'
                END AS access
           FROM comic c
          WHERE c.id = $1 AND c.status = 'published'`,
        [comicId, userId],
      )
      return result.rows[0]?.access ?? null
    },

    async findComicDetail(comicId: number): Promise<ComicDetailRow | null> {
      const result = await db.query<ComicDetailRow>(
        `SELECT c.id, c.title, c.synopsis, c.cover_url AS "coverUrl", c.owner_id AS "ownerId",
                u.nickname AS "authorNickname", u.avatar_url AS "authorAvatar",
                ap.bio AS "authorBio", ap.social_links AS "authorSocialLinks",
                COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.id)
                            FROM comic_genre cg JOIN genre g ON g.id = cg.genre_id
                           WHERE cg.comic_id = c.id), '[]'::json) AS genres,
                COALESCE((SELECT json_agg(json_build_object('name', cr.person_name, 'role', cr.credit_role) ORDER BY cr.id)
                            FROM comic_credit cr WHERE cr.comic_id = c.id), '[]'::json) AS credits,
                (SELECT ${AVERAGE_RATING_SQL} FROM reader_comic rc WHERE rc.comic_id = c.id) AS "averageRating",
                (SELECT count(rc.rating)::int FROM reader_comic rc WHERE rc.comic_id = c.id) AS "ratingsCount",
                (SELECT coalesce(sum(e.views_count), 0)::float8
                   FROM episode e WHERE e.comic_id = c.id AND ${isPublicEpisode('e')}) AS "viewsCount"
           FROM comic c
           JOIN author_profile ap ON ap.user_id = c.owner_id
           JOIN users u ON u.id = ap.user_id
          WHERE c.id = $1`,
        [comicId],
      )
      return result.rows[0] ?? null
    },

    async countEpisodes(comicId: number, userId: number | null, access: ComicAccess): Promise<number> {
      const result = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total
           FROM episode e
          WHERE e.comic_id = $1 AND ${episodeVisibleTo('e', USER, MODE)}`,
        [comicId, userId, access],
      )
      return result.rows[0]?.total ?? 0
    },

    async listEpisodes(
      comicId: number,
      userId: number | null,
      access: ComicAccess,
      limit: number,
      offset: number,
    ): Promise<EpisodeListRow[]> {
      const result = await db.query<EpisodeListRow>(
        `SELECT e.number, e.title, e.preview_url AS "previewUrl",
                coalesce(e.publish_at, e.created_at) AS "publishedAt",
                ${likesCountSql('e')} AS "likesCount", ${likedBySql('e', USER)} AS liked,
                e.access_type AS access, e.price,
                ${purchasedBy('e', USER)} AS purchased
           FROM episode e
          WHERE e.comic_id = $1 AND ${episodeVisibleTo('e', USER, MODE)}
          ORDER BY e.number
          LIMIT $4 OFFSET $5`,
        [comicId, userId, access, limit, offset],
      )
      return result.rows
    },

    /** An episode the user may see, with its neighbours among the episodes the user may see; null otherwise. */
    async findEpisodeForReading(
      comicId: number,
      number: number,
      userId: number | null,
      access: ComicAccess,
      tx: Queryable = db,
    ): Promise<EpisodeReadingRow | null> {
      const result = await tx.query<EpisodeReadingRow>(
        `SELECT e.id AS "episodeId", c.id AS "comicId", c.title AS "comicTitle", e.number, e.title,
                e.access_type AS access, e.price,
                c.owner_id AS "ownerId", c.purchases_blocked AS "purchasesBlocked", e.preview_url AS "previewKey",
                (SELECT count(*)::int FROM episode_page ep WHERE ep.episode_id = e.id) AS "pageCount",
                ${purchasedBy('e', USER)} AS purchased,
                ${likesCountSql('e')} AS "likesCount", ${likedBySql('e', USER)} AS liked,
                (SELECT max(p.number) FROM episode p
                  WHERE p.comic_id = e.comic_id AND p.number < e.number AND ${episodeVisibleTo('p', USER, MODE)}) AS "prevNumber",
                (SELECT min(n.number) FROM episode n
                  WHERE n.comic_id = e.comic_id AND n.number > e.number AND ${episodeVisibleTo('n', USER, MODE)}) AS "nextNumber"
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
          WHERE e.comic_id = $1 AND e.number = $4 AND ${episodeVisibleTo('e', USER, MODE)}`,
        [comicId, userId, access, number],
      )
      return result.rows[0] ?? null
    },

    async listEpisodePages(episodeId: number): Promise<EpisodePageRow[]> {
      const result = await db.query<EpisodePageRow>(
        `SELECT page_number AS "pageNumber", storage_key AS "storageKey"
           FROM episode_page
          WHERE episode_id = $1
          ORDER BY page_number`,
        [episodeId],
      )
      return result.rows
    },

    /**
     * Counts a view of a signed-in reader at most once per 24 hours. One statement: the upsert only changes the row
     * when the last counted view is old enough, and the counter grows only when the upsert changed it. Parallel
     * requests wait for the row lock and then see the new timestamp, so they are not counted twice.
     */
    async recordReaderView(userId: number, episodeId: number): Promise<boolean> {
      const result = await db.query(
        `WITH counted AS (
             INSERT INTO reader_episode (user_id, episode_id, last_viewed_at)
             VALUES ($1, $2, now())
             ON CONFLICT (user_id, episode_id) DO UPDATE
                SET last_viewed_at = now(), updated_at = now()
              WHERE reader_episode.last_viewed_at IS NULL
                 OR reader_episode.last_viewed_at <= now() - interval '24 hours'
             RETURNING 1
         )
         UPDATE episode SET views_count = views_count + 1
          WHERE id = $2 AND EXISTS (SELECT 1 FROM counted)`,
        [userId, episodeId],
      )
      return result.rowCount === 1
    },

    /** Guests are not tracked on the server; the client sends one view per episode per browser session. */
    async recordGuestView(episodeId: number): Promise<void> {
      await db.query('UPDATE episode SET views_count = views_count + 1 WHERE id = $1', [episodeId])
    },
  }
}

export type ComicRepository = ReturnType<typeof createComicRepository>
