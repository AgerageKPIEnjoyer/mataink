// All SQL of moderation: the queue, the material under inspection, verdicts with their audit trail, and the
// publication of scheduled episodes. It is part of ComicRepository (see comicRepository.ts).
//
// Locks follow the order written down in comicAuthoring.ts: the comic row first, the episode row second, both
// FOR NO KEY UPDATE.
import type { ComicCreditDto, EpisodeAccess, EpisodeStatus, GenreDto, VerdictSummary } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'
import type { ComicStatusValue } from './comicAuthoring.js'

// --- Constant fragments (no user input; every value is a query parameter) --------------------------------------

/** What waits for a moderator. A hidden episode or project was deleted by its author, so nobody has to look at it. */
const IN_QUEUE = `e.status = 'on_moderation' AND NOT e.is_hidden AND NOT c.is_hidden`

const GENRES_OF_COMIC = `COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.id)
    FROM comic_genre cg JOIN genre g ON g.id = cg.genre_id
   WHERE cg.comic_id = c.id), '[]'::json)`

// --- Row types ---------------------------------------------------------------------------------------------------

export interface QueueRow {
  episodeId: number
  comicTitle: string
  number: number
  title: string
  coverKey: string | null
  genres: GenreDto[]
  authors: string[]
  createdAt: Date
}

export interface InspectionRow {
  episodeId: number
  number: number
  title: string
  access: EpisodeAccess
  price: number | null
  publishAt: Date | null
  createdAt: Date
  previewKey: string | null
  comicId: number
  comicTitle: string
  synopsis: string
  comicStatus: ComicStatusValue
  coverKey: string | null
  genres: GenreDto[]
  credits: ComicCreditDto[]
  authorNickname: string
}

export interface AuditHistoryRow {
  action: VerdictSummary['action']
  comment: string | null
  createdAt: Date
  moderatorNickname: string
}

export interface VerdictTargetRow {
  episodeId: number
  number: number
  title: string
  status: EpisodeStatus
  comicId: number
  comicTitle: string
  /** The author, who is told about the verdict. */
  ownerId: number
}

/** An episode that has just become published. */
export interface PublishedEpisode {
  episodeId: number
  episodeNumber: number
  episodeTitle: string
  comicTitle: string
}

export interface AuditRecord {
  moderatorId: number
  comicId: number
  episodeId: number
  action: VerdictSummary['action']
  comment: string | null
}

export function createModerationQueries(db: Queryable) {
  return {
    async countQueue(): Promise<number> {
      const result = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM episode e JOIN comic c ON c.id = e.comic_id WHERE ${IN_QUEUE}`,
      )
      return result.rows[0]!.total
    },

    /**
     * Oldest first (ТЗ 4.1.2-15). There is no submission time in the data model, so "oldest" means created first;
     * the id makes the order stable when two times are equal.
     */
    async listQueue(limit: number, offset: number): Promise<QueueRow[]> {
      const result = await db.query<QueueRow>(
        `SELECT e.id AS "episodeId", c.title AS "comicTitle", e.number, e.title, c.cover_url AS "coverKey",
                ${GENRES_OF_COMIC} AS genres,
                COALESCE((SELECT json_agg(cr.person_name ORDER BY cr.id)
                            FROM comic_credit cr WHERE cr.comic_id = c.id), '[]'::json) AS authors,
                e.created_at AS "createdAt"
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
          WHERE ${IN_QUEUE}
          ORDER BY e.created_at, e.id
          LIMIT $1 OFFSET $2`,
        [limit, offset],
      )
      return result.rows
    },

    /** The material of one episode in the queue; null when the episode is not waiting for a verdict. */
    async findForInspection(episodeId: number): Promise<InspectionRow | null> {
      const result = await db.query<InspectionRow>(
        `SELECT e.id AS "episodeId", e.number, e.title, e.access_type AS access, e.price, e.publish_at AS "publishAt",
                e.created_at AS "createdAt", e.preview_url AS "previewKey",
                c.id AS "comicId", c.title AS "comicTitle", c.synopsis, c.status AS "comicStatus",
                c.cover_url AS "coverKey",
                ${GENRES_OF_COMIC} AS genres,
                COALESCE((SELECT json_agg(json_build_object('name', cr.person_name, 'role', cr.credit_role) ORDER BY cr.id)
                            FROM comic_credit cr WHERE cr.comic_id = c.id), '[]'::json) AS credits,
                u.nickname AS "authorNickname"
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
           JOIN users u ON u.id = c.owner_id
          WHERE e.id = $1 AND ${IN_QUEUE}`,
        [episodeId],
      )
      return result.rows[0] ?? null
    },

    /** Earlier verdicts on the episode, oldest first. */
    async listEpisodeAudit(episodeId: number): Promise<AuditHistoryRow[]> {
      const result = await db.query<AuditHistoryRow>(
        `SELECT ma.action, ma.comment, ma.created_at AS "createdAt", u.nickname AS "moderatorNickname"
           FROM moderation_audit ma
           JOIN users u ON u.id = ma.moderator_id
          WHERE ma.episode_id = $1 AND ma.action IN ('approved', 'returned', 'rejected')
          ORDER BY ma.id`,
        [episodeId],
      )
      return result.rows
    },

    /**
     * Locks the comic and then the episode until the transaction ends and returns them as they are NOW, so of two
     * verdicts at the same moment the second one sees the result of the first. Null when there is no such episode,
     * or it (or its project) is hidden.
     */
    async lockForVerdict(episodeId: number, tx: Queryable): Promise<VerdictTargetRow | null> {
      const found = await tx.query<{ comicId: number }>('SELECT comic_id AS "comicId" FROM episode WHERE id = $1', [
        episodeId,
      ])
      const comicId = found.rows[0]?.comicId
      if (comicId === undefined) {
        return null
      }
      const comic = await tx.query<{ ownerId: number; comicTitle: string; hidden: boolean }>(
        `SELECT owner_id AS "ownerId", title AS "comicTitle", is_hidden AS hidden
           FROM comic WHERE id = $1 FOR NO KEY UPDATE`,
        [comicId],
      )
      const episode = await tx.query<{ number: number; title: string; status: EpisodeStatus; hidden: boolean }>(
        'SELECT number, title, status, is_hidden AS hidden FROM episode WHERE id = $1 FOR NO KEY UPDATE',
        [episodeId],
      )
      const project = comic.rows[0]
      const row = episode.rows[0]
      if (!project || !row || project.hidden || row.hidden) {
        return null
      }
      return {
        episodeId,
        number: row.number,
        title: row.title,
        status: row.status,
        comicId,
        comicTitle: project.comicTitle,
        ownerId: project.ownerId,
      }
    },

    /**
     * on_moderation -> published, or -> approved when the publication date is still ahead. The date becomes the later
     * of the chosen one and now (GREATEST ignores NULL), so it always says when readers could first see the episode.
     * Null when the episode was not on moderation.
     */
    async approveEpisode(episodeId: number, tx: Queryable): Promise<'approved' | 'published' | null> {
      const result = await tx.query<{ status: 'approved' | 'published' }>(
        `UPDATE episode
            SET status = CASE WHEN publish_at > now() THEN 'approved' ELSE 'published' END,
                publish_at = GREATEST(publish_at, now())
          WHERE id = $1 AND status = 'on_moderation'
        RETURNING status`,
        [episodeId],
      )
      return result.rows[0]?.status ?? null
    },

    /** on_moderation -> returned or rejected. False when the episode was not on moderation. */
    async declineEpisode(episodeId: number, status: 'returned' | 'rejected', tx: Queryable): Promise<boolean> {
      const result = await tx.query("UPDATE episode SET status = $2 WHERE id = $1 AND status = 'on_moderation'", [
        episodeId,
        status,
      ])
      return result.rowCount === 1
    },

    /** The first approved episode publishes its project. False when it already was published. */
    async publishComic(comicId: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query("UPDATE comic SET status = 'published' WHERE id = $1 AND status = 'draft'", [comicId])
      return result.rowCount === 1
    },

    async insertAudit(record: AuditRecord, tx: Queryable): Promise<void> {
      await tx.query(
        `INSERT INTO moderation_audit (moderator_id, comic_id, episode_id, action, comment)
         VALUES ($1, $2, $3, $4, $5)`,
        [record.moderatorId, record.comicId, record.episodeId, record.action, record.comment],
      )
    },

    /**
     * Marks the approved episodes whose publication date has come and returns them by comic and episode number (an
     * UPDATE alone returns them in no particular order). One statement, safe to run at any time and more than once: an
     * episode is returned by one run only. Readers do not depend on it: the visibility rules look at the date
     * themselves.
     */
    async publishDueEpisodes(tx: Queryable = db): Promise<PublishedEpisode[]> {
      const result = await tx.query<PublishedEpisode>(
        `WITH published AS (
             UPDATE episode e SET status = 'published'
               FROM comic c
              WHERE c.id = e.comic_id AND e.status = 'approved' AND (e.publish_at IS NULL OR e.publish_at <= now())
             RETURNING e.id, e.comic_id, e.number, e.title, c.title AS comic_title
         )
         SELECT id AS "episodeId", number AS "episodeNumber", title AS "episodeTitle", comic_title AS "comicTitle"
           FROM published
          ORDER BY comic_id, number`,
      )
      return result.rows
    },
  }
}
