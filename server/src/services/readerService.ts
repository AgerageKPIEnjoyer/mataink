// Reading an episode and counting views (ТЗ 4.1.1-06, 4.1.3-04, 4.1.5-09).
import type { EpisodeMeta, EpisodeReadResponse, LockReason, ViewResponse } from '@mataink/shared'
import { notFoundError } from '../errors.js'
import type { ComicRepository, EpisodeReadingRow } from '../repositories/comicRepository.js'
import type { StorageService } from './storageService.js'
import type { AuthContext } from './tokens.js'

export interface ReaderServiceDependencies {
  comics: ComicRepository
  storage: StorageService
}

/** Free episodes are open to everybody; a paid one only to the user who bought it and to the comic's own author. */
const canRead = (episode: EpisodeReadingRow, auth: AuthContext | undefined): boolean =>
  episode.access === 'free' || episode.purchased || episode.ownerId === auth?.userId

function lockReason(auth: AuthContext | undefined): LockReason {
  if (!auth) {
    return 'login_required'
  }
  return auth.role === 'moderator' ? 'moderator_cannot_purchase' : 'purchase_required'
}

export function createReaderService({ comics, storage }: ReaderServiceDependencies) {
  /** The episode as this viewer may see it; a missing, unpublished or hidden one is the same 404. */
  async function requireEpisode(
    comicId: number,
    number: number,
    auth: AuthContext | undefined,
  ): Promise<EpisodeReadingRow> {
    const userId = auth?.userId ?? null
    const access = await comics.findComicAccess(comicId, userId)
    const episode = access ? await comics.findEpisodeForReading(comicId, number, userId, access) : null
    if (!episode) {
      throw notFoundError()
    }
    return episode
  }

  return {
    async getEpisode(comicId: number, number: number, auth: AuthContext | undefined): Promise<EpisodeReadResponse> {
      const episode = await requireEpisode(comicId, number, auth)
      const meta: EpisodeMeta = {
        comicId: episode.comicId,
        comicTitle: episode.comicTitle,
        number: episode.number,
        title: episode.title,
        access: episode.access,
        price: episode.price,
        prevNumber: episode.prevNumber,
        nextNumber: episode.nextNumber,
      }
      if (!canRead(episode, auth)) {
        // No page keys are read and no page links are made for a locked episode; only their number is shown.
        return {
          ...meta,
          locked: true,
          lockReason: lockReason(auth),
          pageCount: episode.pageCount,
          previewUrl: await storage.resolveMediaUrl(episode.previewKey),
        }
      }
      const pages = await comics.listEpisodePages(episode.episodeId)
      const urls = await storage.pageUrls(pages.map((page) => page.storageKey))
      return {
        ...meta,
        locked: false,
        pages: pages.map((page, index) => ({ pageNumber: page.pageNumber, url: urls[index]! })),
      }
    },

    /** Moderators are not readers, and a locked episode was not read, so neither counts. */
    async recordView(comicId: number, number: number, auth: AuthContext | undefined): Promise<ViewResponse> {
      const episode = await requireEpisode(comicId, number, auth)
      if (!canRead(episode, auth) || auth?.role === 'moderator') {
        return { counted: false }
      }
      if (!auth) {
        await comics.recordGuestView(episode.episodeId)
        return { counted: true }
      }
      return { counted: await comics.recordReaderView(auth.userId, episode.episodeId) }
    },
  }
}

export type ReaderService = ReturnType<typeof createReaderService>
