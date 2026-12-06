// Moderation (ТЗ 4.1.5, 4.1.2-15 .. 4.1.2-19). This part: the author submits an episode for moderation.
import type { SubmitResponse } from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import { episodeIncompleteError, episodeLockedError, episodeRejectedError, notFoundError } from '../errors.js'
import type { Logger } from '../logger.js'
import type { ComicRepository } from '../repositories/comicRepository.js'
import { submitIssuesOf } from './episodeRules.js'

export interface ModerationServiceDependencies {
  comics: ComicRepository
  runInTransaction: TransactionRunner
  logger: Logger
}

export function createModerationService({ comics, runInTransaction, logger }: ModerationServiceDependencies) {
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
  }
}

export type ModerationService = ReturnType<typeof createModerationService>
