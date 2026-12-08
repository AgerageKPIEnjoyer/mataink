// Moderation queue, inspection and verdict (ТЗ 4.1.2-15 .. 4.1.2-19, 4.1.3-16 .. 4.1.3-18). Used by the API and the client.
import * as z from 'zod'
import type { ComicStatus, VerdictSummary } from './author.js'
import { pageSchema } from './catalog.js'
import type { ComicCreditDto, EpisodeAccess, EpisodePageDto, GenreDto, PageInfo } from './catalog.js'
import { CONTENT_MESSAGES, moderationCommentSchema } from './content.js'
import { MODERATION_VERDICTS } from './enums.js'
import type { EpisodeStatus, ModerationVerdict } from './enums.js'

export const MODERATION_QUEUE_PAGE_SIZE = 10

export const MODERATION_MESSAGES = {
  verdictInvalid: 'Оберіть вердикт: схвалити, повернути на доопрацювання або відхилити',
  notOnModeration: 'Цей епізод уже не на модерації: вердикт щодо нього вже винесено',
} as const

export const VERDICT_LABELS: Record<ModerationVerdict, string> = {
  approve: 'Схвалити',
  return: 'Повернути на доопрацювання',
  reject: 'Відхилити',
}

/** A comment is mandatory for «повернути» and «відхилити» (ТЗ 4.1.3-18). */
export const verdictNeedsComment = (verdict: ModerationVerdict): boolean => verdict !== 'approve'

export const moderationQueueQuerySchema = z.object({ page: pageSchema })
export type ModerationQueueQuery = z.output<typeof moderationQueueQuerySchema>

/** Body of POST /api/moderation/episodes/:id/verdict. */
export const verdictSchema = z
  .object({
    verdict: z.enum(MODERATION_VERDICTS, { error: MODERATION_MESSAGES.verdictInvalid }),
    comment: moderationCommentSchema.optional(),
  })
  .superRefine((value, context) => {
    if (verdictNeedsComment(value.verdict) && !value.comment) {
      context.addIssue({ code: 'custom', message: CONTENT_MESSAGES.commentRequired, path: ['comment'] })
    }
  })

export type VerdictInput = z.input<typeof verdictSchema>
export type Verdict = z.output<typeof verdictSchema>

// --- Response shapes --------------------------------------------------------------------------------------------

export interface ModerationQueueItem {
  episodeId: number
  comicTitle: string
  episodeNumber: number
  episodeTitle: string
  coverUrl: string | null
  genres: GenreDto[]
  /** Names from the credits of the comic. */
  authors: string[]
  /**
   * ISO time. The data model stores no submission time, so this is when the episode was CREATED; the queue is
   * ordered by it, oldest first.
   */
  submittedAt: string
}

export interface ModerationQueueResponse extends PageInfo {
  items: ModerationQueueItem[]
}

/** One earlier verdict on the same episode. */
export interface ModerationRecord extends VerdictSummary {
  moderatorNickname: string
}

export interface ModerationEpisodeDetail {
  episodeId: number
  number: number
  title: string
  access: EpisodeAccess
  price: number | null
  /** ISO time or null. */
  publishAt: string | null
  /** ISO time; see ModerationQueueItem.submittedAt. */
  submittedAt: string
  previewUrl: string | null
  /** Signed links, valid for at most 15 minutes. */
  pages: EpisodePageDto[]
  comic: {
    id: number
    title: string
    synopsis: string
    /** 'draft': this is the first episode to be approved, so the project itself is moderated with it. */
    status: ComicStatus
    coverUrl: string | null
    genres: GenreDto[]
    credits: ComicCreditDto[]
    authorNickname: string
  }
  history: ModerationRecord[]
  /** Episodes waiting in the queue, this one included. */
  queueSize: number
}

export interface VerdictResponse {
  /** 'published' or 'approved' (waiting for the publication date) after an approval. */
  status: EpisodeStatus
}
