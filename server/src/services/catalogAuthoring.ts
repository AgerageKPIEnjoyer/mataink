// The author's side of the catalog (ТЗ 4.1.3-10 .. 4.1.3-15, 4.1.4-08): projects, episodes, their pictures, and
// delete/hide. It is part of CatalogService (see catalogService.ts).
//
// Ownership is part of every query (the repository never returns someone else's row), so a foreign id is a 404.
// Files are checked and stored OUTSIDE database transactions (a transfer must not hold one of the five connections);
// the rows are then written in a short transaction under the comic/episode locks, and objects uploaded for a request
// that did not make it into the database are removed again.
import {
  AUTHOR_MESSAGES,
  canRestoreEpisode,
  checkEpisodeAccess,
  CONTENT_MESSAGES,
  MAX_EPISODE_PAGES,
  publishAtProblem,
} from '@mataink/shared'
import type {
  AuthorComicDetail,
  AuthorComicItem,
  AuthorComicsResponse,
  AuthorStatsResponse,
  AuthorEpisodeDetail,
  AuthorEpisodeItem,
  ComicFields,
  DeleteResponse,
  EpisodeCreatedResponse,
  EpisodePatchInput,
  PageUploadResponse,
  PagesResponse,
  RestoreResponse,
  VerdictSummary,
} from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import {
  AppError,
  comicLockedError,
  episodeLockedError,
  notFoundError,
  pageLimitError,
  validationError,
} from '../errors.js'
import type { Logger } from '../logger.js'
import type { ComicRepository } from '../repositories/comicRepository.js'
import type { OwnEpisodeListRow, OwnEpisodeRow } from '../repositories/comicAuthoring.js'
import { editModeOf, lockedEpisodeError, submitIssuesOf } from './episodeRules.js'
import type { StorageService } from './storageService.js'

export interface CatalogAuthoringDependencies {
  comics: ComicRepository
  storage: StorageService
  runInTransaction: TransactionRunner
  logger: Logger
}

type VerdictRow = Pick<OwnEpisodeRow, 'verdictAction' | 'verdictComment' | 'verdictAt'>

const toVerdict = (row: VerdictRow): VerdictSummary | null =>
  row.verdictAction && row.verdictAt
    ? { action: row.verdictAction, comment: row.verdictComment, createdAt: row.verdictAt.toISOString() }
    : null

export function createCatalogAuthoring({ comics, storage, runInTransaction, logger }: CatalogAuthoringDependencies) {
  /** The leftovers of rows that were deleted or replaced. Best effort: a failure is logged and nothing else. */
  async function removeUnreferenced(keys: (string | null)[], reason: string): Promise<void> {
    const wanted = keys.filter((key): key is string => key !== null)
    if (wanted.length === 0) return
    try {
      await storage.deleteObjects(await comics.findUnreferencedKeys(wanted), reason)
    } catch {
      logger.error('storage_cleanup_failed', { reason, objects: wanted.length })
    }
  }

  /** Every file of a request is accounted for in the log of the system (ТЗ 4.5.2-02): ids and reasons, no names. */
  async function logged<T>(userId: number, kind: string, work: () => Promise<T>): Promise<T> {
    try {
      const result = await work()
      logger.info('upload_accepted', { userId, kind })
      return result
    } catch (error) {
      if (error instanceof AppError) {
        logger.warn('upload_rejected', { userId, kind, code: error.code, status: error.status })
      }
      throw error
    }
  }

  async function toEpisodeItem(row: OwnEpisodeListRow): Promise<AuthorEpisodeItem> {
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      status: row.status,
      access: row.access,
      price: row.price,
      publishAt: row.publishAt?.toISOString() ?? null,
      previewUrl: await storage.resolveMediaUrl(row.previewKey),
      pageCount: row.pageCount,
      viewsCount: row.viewsCount,
      editMode: editModeOf(row.status),
      willHide: row.willHide,
      lastVerdict: toVerdict(row),
    }
  }

  /** The episode of this author, or a 404. Not locked: for the pre-checks before a file is read. */
  async function requireEpisode(ownerId: number, episodeId: number): Promise<OwnEpisodeRow> {
    const episode = await comics.findOwnEpisode(ownerId, episodeId)
    if (!episode) {
      throw notFoundError()
    }
    return episode
  }

  /** Locks the episode and returns it as it is now. A 404 when it is not theirs, a 409 when its status forbids edits. */
  async function lockEditableEpisode(
    ownerId: number,
    episodeId: number,
    tx: Parameters<Parameters<TransactionRunner>[0]>[0],
  ): Promise<OwnEpisodeRow> {
    const locked = await comics.lockOwnEpisode(ownerId, episodeId, tx, false)
    const episode = locked ? await comics.findOwnEpisode(ownerId, episodeId, tx) : null
    if (!episode) {
      throw notFoundError()
    }
    if (editModeOf(episode.status) !== 'full') {
      throw lockedEpisodeError(episode.status)
    }
    return episode
  }

  /**
   * Cheap checks before the body of an upload is read: the episode is the author's and can take pictures.
   * (They are repeated under the lock when the rows are written.)
   */
  async function checkUploadTarget(ownerId: number, episodeId: number): Promise<void> {
    const episode = await requireEpisode(ownerId, episodeId)
    if (editModeOf(episode.status) !== 'full') {
      throw lockedEpisodeError(episode.status)
    }
  }

  async function checkGenres(genreIds: number[]): Promise<void> {
    if ((await comics.countGenres(genreIds)) !== genreIds.length) {
      throw validationError({ genreIds: CONTENT_MESSAGES.genresInvalid })
    }
  }

  return {
    // --- Projects --------------------------------------------------------------------------------------------

    authorStats(ownerId: number): Promise<AuthorStatsResponse> {
      return comics.authorStats(ownerId)
    },

    async listMine(ownerId: number): Promise<AuthorComicsResponse> {
      const [comicRows, episodeRows, hiddenRows] = await Promise.all([
        comics.listOwnComics(ownerId),
        comics.listOwnEpisodes(ownerId),
        comics.listOwnHiddenEpisodes(ownerId),
      ])
      const items = await Promise.all(episodeRows.map(async (row) => ({ comicId: row.comicId, item: await toEpisodeItem(row) })))
      const result: AuthorComicItem[] = await Promise.all(
        comicRows.map(async (row) => ({
          id: row.id,
          title: row.title,
          status: row.status,
          coverUrl: await storage.resolveMediaUrl(row.coverKey),
          willHide: row.willHide,
          editable: row.editable,
          episodes: items.filter((entry) => entry.comicId === row.id).map((entry) => entry.item),
          hiddenEpisodes: hiddenRows
            .filter((hidden) => hidden.comicId === row.id)
            .map((hidden) => ({
              id: hidden.id,
              number: hidden.number,
              title: hidden.title,
              status: hidden.status,
              restorable: canRestoreEpisode(hidden.status),
            })),
        })),
      )
      return { comics: result }
    },

    async getOwnComic(ownerId: number, comicId: number): Promise<AuthorComicDetail> {
      const comic = await comics.findOwnComic(ownerId, comicId)
      if (!comic) {
        throw notFoundError()
      }
      return {
        id: comic.id,
        title: comic.title,
        synopsis: comic.synopsis,
        status: comic.status,
        coverUrl: await storage.resolveMediaUrl(comic.coverKey),
        genres: comic.genres,
        credits: comic.credits,
        editable: comic.editable,
      }
    },

    /** A new project in the status «Чернетка» (ТЗ 4.1.3-10). The fields were validated by comicFieldsSchema. */
    async createComic(ownerId: number, fields: ComicFields, cover: Buffer): Promise<number> {
      await checkGenres(fields.genreIds)
      const stored = await logged(ownerId, 'cover', () => storage.uploadImage('cover', cover, 'covers'))
      try {
        return await runInTransaction(async (tx) => {
          const id = await comics.insertComic(ownerId, fields, stored.key, tx)
          await comics.replaceGenres(id, fields.genreIds, tx)
          await comics.replaceCredits(id, fields.credits, tx)
          return id
        })
      } catch (error) {
        await storage.deleteObjects([stored.key], 'comic_create_failed')
        throw error
      }
    },

    /** Editable only while the project is a draft and none of its episodes is on moderation. */
    async updateComic(ownerId: number, comicId: number, fields: ComicFields, cover: Buffer | null): Promise<void> {
      const current = await comics.findOwnComic(ownerId, comicId)
      if (!current) {
        throw notFoundError()
      }
      if (!current.editable) {
        throw comicLockedError()
      }
      await checkGenres(fields.genreIds)
      const stored = cover ? await logged(ownerId, 'cover', () => storage.uploadImage('cover', cover, 'covers')) : null
      try {
        const replaced = await runInTransaction(async (tx) => {
          const locked = await comics.lockOwnComic(ownerId, comicId, tx)
          if (!locked) {
            throw notFoundError()
          }
          // Checked again under the lock: an episode may have been submitted meanwhile.
          if (locked.status !== 'draft' || (await comics.hasEpisodeOnModeration(comicId, tx))) {
            throw comicLockedError()
          }
          const oldKey = await comics.updateComic(comicId, fields, stored?.key ?? null, tx)
          await comics.replaceGenres(comicId, fields.genreIds, tx)
          await comics.replaceCredits(comicId, fields.credits, tx)
          return oldKey
        })
        await removeUnreferenced([replaced], 'cover_replaced')
      } catch (error) {
        if (stored) {
          await storage.deleteObjects([stored.key], 'comic_update_failed')
        }
        throw error
      }
    },

    /**
     * Removes the project for good, or hides it when someone bought one of its episodes or a moderator ruled on it
     * (ТЗ 4.1.3-15). Readers who bought an episode keep it (the rules of the public catalog treat a hidden comic).
     */
    async deleteComic(ownerId: number, comicId: number): Promise<DeleteResponse> {
      const outcome = await runInTransaction(async (tx) => {
        if (!(await comics.lockOwnComic(ownerId, comicId, tx))) {
          throw notFoundError()
        }
        // Under the lock of the comic, like a submission and a verdict: the answer cannot change meanwhile.
        if (await comics.hasEpisodeOnModeration(comicId, tx)) {
          throw comicLockedError(AUTHOR_MESSAGES.deleteComicOnModeration)
        }
        if (await comics.comicHasHistory(comicId, tx)) {
          await comics.hideComic(comicId, tx)
          return { result: 'hidden' as const, keys: [] }
        }
        const keys = await comics.listComicKeys(comicId, tx)
        await comics.deleteComic(comicId, tx)
        return { result: 'deleted' as const, keys }
      })
      logger.info(outcome.result === 'deleted' ? 'comic_deleted' : 'comic_hidden', { userId: ownerId, comicId })
      await removeUnreferenced(outcome.keys, 'comic_deleted')
      return { result: outcome.result }
    },

    // --- Episodes --------------------------------------------------------------------------------------------

    /** A new draft. The number is assigned here (the highest one plus one) under the lock of the comic. */
    async createEpisode(
      ownerId: number,
      comicId: number,
      input: { title: string; accessType: 'free' | 'paid'; price: number | null; publishAt: string | null },
    ): Promise<EpisodeCreatedResponse> {
      const dateProblem = input.publishAt ? publishAtProblem(input.publishAt) : null
      if (dateProblem) {
        throw validationError({ publishAt: dateProblem })
      }
      return runInTransaction(async (tx) => {
        if (!(await comics.lockOwnComic(ownerId, comicId, tx))) {
          throw notFoundError()
        }
        return comics.insertEpisode(
          comicId,
          { title: input.title, access: input.accessType, price: input.price, publishAt: input.publishAt },
          tx,
        )
      })
    },

    async getEpisode(ownerId: number, episodeId: number): Promise<AuthorEpisodeDetail> {
      const episode = await requireEpisode(ownerId, episodeId)
      const pages = await comics.listPages(episodeId)
      const urls = await storage.pageUrls(pages.map((page) => page.storageKey))
      return {
        id: episode.id,
        comicId: episode.comicId,
        comicTitle: episode.comicTitle,
        number: episode.number,
        title: episode.title,
        status: episode.status,
        access: episode.access,
        price: episode.price,
        publishAt: episode.publishAt?.toISOString() ?? null,
        previewUrl: await storage.resolveMediaUrl(episode.previewKey),
        pages: pages.map((page, index) => ({ id: page.id, pageNumber: page.pageNumber, url: urls[index]! })),
        editMode: editModeOf(episode.status),
        submitIssues: submitIssuesOf(episode),
        lastVerdict: toVerdict(episode),
      }
    },

    /**
     * Changes the fields that were sent. In a draft and after a return everything may change; for an approved or
     * published episode only the price (it applies at once, ТЗ 4.1.5); otherwise it is a 409.
     */
    async updateEpisode(ownerId: number, episodeId: number, patch: EpisodePatchInput): Promise<void> {
      const nextPublishAt = patch.publishAt
      await runInTransaction(async (tx) => {
        if (!(await comics.lockOwnEpisode(ownerId, episodeId, tx, false))) {
          throw notFoundError()
        }
        const episode = await comics.findOwnEpisode(ownerId, episodeId, tx)
        if (!episode) {
          throw notFoundError()
        }
        const mode = editModeOf(episode.status)
        if (mode === 'read_only') {
          throw lockedEpisodeError(episode.status)
        }

        const storedPublishAt = episode.publishAt?.toISOString() ?? null
        const publishAtChanged =
          nextPublishAt !== undefined &&
          (nextPublishAt === null ? storedPublishAt !== null : Date.parse(nextPublishAt) !== episode.publishAt?.getTime())
        const titleChanged = patch.title !== undefined && patch.title !== episode.title
        if (mode === 'price_only' && (titleChanged || publishAtChanged)) {
          throw lockedEpisodeError(episode.status)
        }
        // A date that was valid when it was typed and has passed since is only checked when it is being set now.
        const dateProblem = publishAtChanged && nextPublishAt ? publishAtProblem(nextPublishAt) : null
        if (dateProblem) {
          throw validationError({ publishAt: dateProblem })
        }

        const access = patch.accessType ?? episode.access
        const price = patch.price !== undefined ? patch.price : access === 'free' ? null : episode.price
        const accessProblem = checkEpisodeAccess(access, price)
        if (accessProblem) {
          throw validationError({ price: accessProblem })
        }
        await comics.updateEpisode(
          episodeId,
          {
            title: patch.title ?? episode.title,
            access,
            price,
            publishAt: publishAtChanged ? (nextPublishAt ?? null) : storedPublishAt,
          },
          tx,
        )
      })
    },

    /**
     * Removes the episode for good, or hides it when it was bought or a moderator ruled on it (ТЗ 4.1.3-15).
     * Not while it waits for the moderator: the verdict would land on an episode the author can no longer see.
     */
    async deleteEpisode(ownerId: number, episodeId: number): Promise<DeleteResponse> {
      const outcome = await runInTransaction(async (tx) => {
        const locked = await comics.lockOwnEpisode(ownerId, episodeId, tx, true)
        if (!locked) {
          throw notFoundError()
        }
        if (locked.status === 'on_moderation') {
          throw episodeLockedError(AUTHOR_MESSAGES.deleteOnModeration)
        }
        if (await comics.episodeHasHistory(episodeId, tx)) {
          await comics.hideEpisode(episodeId, tx)
          return { result: 'hidden' as const, keys: [] }
        }
        const keys = await comics.listEpisodeKeys(episodeId, tx)
        await comics.deleteEpisode(episodeId, tx)
        return { result: 'deleted' as const, keys }
      })
      logger.info(outcome.result === 'deleted' ? 'episode_deleted' : 'episode_hidden', { userId: ownerId, episodeId })
      await removeUnreferenced(outcome.keys, 'episode_deleted')
      return { result: outcome.result }
    },

    /**
     * Brings back an episode the author hid. It keeps its number and its status (a hidden episode is never
     * on moderation: the delete is refused then). A rejected episode stays hidden: that verdict is final. Buyers
     * kept their access all along, so purchases are no reason to refuse.
     */
    async restoreEpisode(ownerId: number, episodeId: number): Promise<RestoreResponse> {
      const status = await runInTransaction(async (tx) => {
        const locked = await comics.lockOwnHiddenEpisode(ownerId, episodeId, tx)
        if (!locked) {
          throw notFoundError()
        }
        if (!canRestoreEpisode(locked.status)) {
          throw episodeLockedError(AUTHOR_MESSAGES.restoreRejected)
        }
        await comics.unhideEpisode(episodeId, tx)
        return locked.status
      })
      logger.info('episode_restored', { userId: ownerId, episodeId })
      return { status }
    },

    // --- Pictures --------------------------------------------------------------------------------------------

    checkUploadTarget,

    async setPreview(ownerId: number, episodeId: number, bytes: Buffer): Promise<void> {
      await checkUploadTarget(ownerId, episodeId)
      const stored = await logged(ownerId, 'preview', () => storage.uploadImage('preview', bytes, 'previews'))
      try {
        const replaced = await runInTransaction(async (tx) => {
          await lockEditableEpisode(ownerId, episodeId, tx)
          return comics.setEpisodePreview(episodeId, stored.key, tx)
        })
        await removeUnreferenced([replaced], 'preview_replaced')
      } catch (error) {
        await storage.deleteObjects([stored.key], 'preview_failed')
        throw error
      }
    },

    /** Adds one picture after the last page. The number is taken under the lock of the episode, so parallel uploads never clash. */
    async appendPage(ownerId: number, episodeId: number, bytes: Buffer): Promise<PageUploadResponse> {
      const before = await requireEpisode(ownerId, episodeId)
      if (editModeOf(before.status) !== 'full') {
        throw lockedEpisodeError(before.status)
      }
      if (before.pageCount >= MAX_EPISODE_PAGES) {
        throw pageLimitError()
      }
      const stored = await logged(ownerId, 'page', () => storage.uploadImage('page', bytes, `pages/${episodeId}`))
      try {
        const page = await runInTransaction(async (tx) => {
          const episode = await lockEditableEpisode(ownerId, episodeId, tx)
          if (episode.pageCount >= MAX_EPISODE_PAGES) {
            throw pageLimitError()
          }
          return comics.appendPage(episodeId, stored.key, tx)
        })
        const [url] = await storage.pageUrls([page.storageKey])
        return {
          page: { id: page.id, pageNumber: page.pageNumber, url: url! },
          // The count is the number of the new page: pages are always numbered without gaps.
          pageCount: page.pageNumber,
        }
      } catch (error) {
        await storage.deleteObjects([stored.key], 'page_failed')
        throw error
      }
    },

    /**
     * Replaces ALL pages by the pages of a CBZ file on disk. The new pages are stored first, then the rows are
     * swapped in one transaction, then the old objects are removed. If anything fails the old pages stay as they
     * were and the new objects are removed again.
     */
    async replaceFromArchive(ownerId: number, episodeId: number, archivePath: string): Promise<PagesResponse> {
      await checkUploadTarget(ownerId, episodeId)
      const stored = await logged(ownerId, 'archive', () => storage.uploadArchive(archivePath, `pages/${episodeId}`))
      try {
        const replaced = await runInTransaction(async (tx) => {
          await lockEditableEpisode(ownerId, episodeId, tx)
          return comics.replacePages(
            episodeId,
            stored.map((image) => image.key),
            tx,
          )
        })
        await removeUnreferenced(replaced, 'archive_replaced')
      } catch (error) {
        await storage.deleteObjects(
          stored.map((image) => image.key),
          'archive_failed',
        )
        throw error
      }
      const pages = await comics.listPages(episodeId)
      const urls = await storage.pageUrls(pages.map((page) => page.storageKey))
      return { pages: pages.map((page, index) => ({ id: page.id, pageNumber: page.pageNumber, url: urls[index]! })) }
    },

    /** Removes one page; the following pages move up so that numbers stay consecutive. */
    async deletePage(ownerId: number, episodeId: number, pageId: number): Promise<void> {
      await checkUploadTarget(ownerId, episodeId)
      const key = await runInTransaction(async (tx) => {
        await lockEditableEpisode(ownerId, episodeId, tx)
        const removed = await comics.deletePage(episodeId, pageId, tx)
        if (removed === null) {
          throw notFoundError()
        }
        return removed
      })
      await removeUnreferenced([key], 'page_deleted')
    },

    async deleteAllPages(ownerId: number, episodeId: number): Promise<void> {
      await checkUploadTarget(ownerId, episodeId)
      const keys = await runInTransaction(async (tx) => {
        await lockEditableEpisode(ownerId, episodeId, tx)
        return comics.deleteAllPages(episodeId, tx)
      })
      await removeUnreferenced(keys, 'pages_cleared')
    },
  }
}

export type CatalogAuthoring = ReturnType<typeof createCatalogAuthoring>
