// Moderation (ТЗ 4.1.5, 4.1.2-15 .. 4.1.2-19): the author submits an episode, the moderator takes it from the queue,
// inspects it and gives a verdict, and an approved episode is published when its date comes.
import { MODERATION_QUEUE_PAGE_SIZE } from '@mataink/shared'
import type {
  ModerationEpisodeDetail,
  ModerationQueueQuery,
  ModerationQueueResponse,
  SubmitResponse,
  Verdict,
  VerdictResponse,
} from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import {
  episodeIncompleteError,
  episodeLockedError,
  episodeRejectedError,
  notFoundError,
  notOnModerationError,
} from '../errors.js'
import type { Logger } from '../logger.js'
import type { ComicRepository } from '../repositories/comicRepository.js'
import { submitIssuesOf } from './episodeRules.js'
import type { NotificationService } from './notificationService.js'
import type { StorageService } from './storageService.js'

export interface ModerationServiceDependencies {
  comics: ComicRepository
  storage: StorageService
  notifications: NotificationService
  runInTransaction: TransactionRunner
  logger: Logger
}

/** The word of the audit trail for each verdict. */
const AUDIT_ACTIONS = { approve: 'approved', return: 'returned', reject: 'rejected' } as const

export function createModerationService({
  comics,
  storage,
  notifications,
  runInTransaction,
  logger,
}: ModerationServiceDependencies) {
  return {
    /**
     * draft or returned -> on_moderation. The comic and then the episode are locked (the common lock order), so
     * the project cannot be edited and no page can change between the completeness check and the new status.
     * A parallel second click finds the episode already on moderation and gets the same answer (idempotent).
     */
    async submitEpisode(ownerId: number, episodeId: number): Promise<SubmitResponse> {
      const outcome = await runInTransaction(async (tx) => {
        if (!(await comics.lockOwnEpisode(ownerId, episodeId, tx, true))) {
          throw notFoundError()
        }
        const episode = await comics.findOwnEpisode(ownerId, episodeId, tx)
        if (!episode) {
          throw notFoundError()
        }
        if (episode.status === 'on_moderation') {
          return { submitted: false }
        }
        if (episode.status === 'rejected') {
          throw episodeRejectedError()
        }
        if (episode.status !== 'draft' && episode.status !== 'returned') {
          throw episodeLockedError('Цей епізод уже пройшов модерацію')
        }
        const issues = submitIssuesOf(episode)
        if (issues.length > 0) {
          throw episodeIncompleteError(issues)
        }
        // The conditional UPDATE is the last word: it changes the row only from one of the two allowed statuses.
        return { submitted: await comics.submitEpisode(episodeId, tx) }
      })
      if (outcome.submitted) {
        logger.info('episode_submitted', { userId: ownerId, episodeId })
      }
      return { status: 'on_moderation' }
    },

    async listQueue(query: ModerationQueueQuery): Promise<ModerationQueueResponse> {
      const [total, rows] = await Promise.all([
        comics.countQueue(),
        comics.listQueue(MODERATION_QUEUE_PAGE_SIZE, (query.page - 1) * MODERATION_QUEUE_PAGE_SIZE),
      ])
      const items = await Promise.all(
        rows.map(async (row) => ({
          episodeId: row.episodeId,
          comicTitle: row.comicTitle,
          episodeNumber: row.number,
          episodeTitle: row.title,
          coverUrl: await storage.resolveMediaUrl(row.coverKey),
          genres: row.genres,
          authors: row.authors,
          submittedAt: row.createdAt.toISOString(),
        })),
      )
      return {
        items,
        page: query.page,
        pageSize: MODERATION_QUEUE_PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / MODERATION_QUEUE_PAGE_SIZE),
      }
    },

    /**
     * Everything the moderator has to look at (ТЗ 4.1.3-16). Only an episode in the queue can be opened: this is the
     * one place where a moderator gets links to pages that are not public, paid ones included.
     */
    async inspectEpisode(episodeId: number): Promise<ModerationEpisodeDetail> {
      const episode = await comics.findForInspection(episodeId)
      if (!episode) {
        throw notFoundError()
      }
      const [pages, history, queueSize] = await Promise.all([
        comics.listPages(episodeId),
        comics.listEpisodeAudit(episodeId),
        comics.countQueue(),
      ])
      const [urls, previewUrl, coverUrl] = await Promise.all([
        storage.pageUrls(pages.map((page) => page.storageKey)),
        storage.resolveMediaUrl(episode.previewKey),
        storage.resolveMediaUrl(episode.coverKey),
      ])
      return {
        episodeId: episode.episodeId,
        number: episode.number,
        title: episode.title,
        access: episode.access,
        price: episode.price,
        publishAt: episode.publishAt?.toISOString() ?? null,
        submittedAt: episode.createdAt.toISOString(),
        previewUrl,
        pages: pages.map((page, index) => ({ pageNumber: page.pageNumber, url: urls[index]! })),
        comic: {
          id: episode.comicId,
          title: episode.comicTitle,
          synopsis: episode.synopsis,
          status: episode.comicStatus,
          coverUrl,
          genres: episode.genres,
          credits: episode.credits,
          authorNickname: episode.authorNickname,
        },
        history: history.map((record) => ({ ...record, createdAt: record.createdAt.toISOString() })),
        queueSize,
      }
    },

    /**
     * The verdict, its audit row, the new status and the notification of the author are one transaction: either all
     * of them happen or none. Under the locks only an episode that is still on moderation can be ruled on, so a
     * second verdict (a double click, another tab) is a 409 and leaves no trace.
     */
    async decide(moderatorId: number, episodeId: number, { verdict, comment }: Verdict): Promise<VerdictResponse> {
      const text = comment || null
      const status = await runInTransaction(async (tx) => {
        const episode = await comics.lockForVerdict(episodeId, tx)
        if (!episode) {
          throw notFoundError()
        }
        if (episode.status !== 'on_moderation') {
          throw notOnModerationError()
        }

        let next: VerdictResponse['status']
        if (verdict === 'approve') {
          const approved = await comics.approveEpisode(episodeId, tx)
          if (!approved) {
            throw notOnModerationError()
          }
          // The project is moderated together with its first episode and appears in the catalog with it.
          await comics.publishComic(episode.comicId, tx)
          // With a publication date ahead, the publication job tells the readers instead.
          if (approved === 'published') {
            await notifications.newEpisode(
              {
                episodeId,
                comicTitle: episode.comicTitle,
                episodeNumber: episode.number,
                episodeTitle: episode.title,
              },
              tx,
            )
          }
          next = approved
        } else {
          next = verdict === 'return' ? 'returned' : 'rejected'
          if (!(await comics.declineEpisode(episodeId, next, tx))) {
            throw notOnModerationError()
          }
        }

        await comics.insertAudit(
          { moderatorId, comicId: episode.comicId, episodeId, action: AUDIT_ACTIONS[verdict], comment: text },
          tx,
        )
        await notifications.moderationVerdict(
          episode.ownerId,
          {
            verdict,
            comicTitle: episode.comicTitle,
            episodeNumber: episode.number,
            episodeTitle: episode.title,
            comment: text,
            scheduled: next === 'approved',
          },
          tx,
        )
        return next
      })
      // The comment is not logged: it is free text about a person's work.
      logger.info('moderation_verdict', { moderatorId, episodeId, action: AUDIT_ACTIONS[verdict], status })
      return { status }
    },

    /**
     * Used by the publication job. Returns how many episodes became published. The new status and the notifications
     * of the readers are one transaction: after a failure the next run does both again.
     */
    publishDueEpisodes(): Promise<number> {
      return runInTransaction(async (tx) => {
        const published = await comics.publishDueEpisodes(tx)
        for (const episode of published) {
          await notifications.newEpisode(episode, tx)
        }
        return published.length
      })
    },
  }
}

export type ModerationService = ReturnType<typeof createModerationService>
