// Reading an episode and counting views (ТЗ 4.1.1-06, 4.1.3-04, 4.1.5-09), the reader's library (ТЗ 4.1.3-05) and
// the rating of comics (ТЗ 4.1.5-07).
import { LIBRARY_PAGE_SIZE } from '@mataink/shared'
import type {
  ComicListResponse,
  EpisodeMeta,
  EpisodeReadResponse,
  LibraryStateResponse,
  LikeAccess,
  LikeResponse,
  LockReason,
  PurchaseListResponse,
  RatingResponse,
  ViewResponse,
} from '@mataink/shared'
import { likePurchaseRequiredError, notFoundError, ownComicRatingError, ownEpisodeLikeError } from '../errors.js'
import type { ComicRepository, EpisodeReadingRow } from '../repositories/comicRepository.js'
import { toComicListItems } from './catalogService.js'
import type { StorageService } from './storageService.js'
import type { AuthContext } from './tokens.js'

export interface ReaderServiceDependencies {
  comics: ComicRepository
  storage: StorageService
}

/** Free episodes are open to everybody; a paid one only to the user who bought it and to the comic's own author. */
const canRead = (episode: EpisodeReadingRow, auth: AuthContext | undefined): boolean =>
  episode.access === 'free' || episode.purchased || episode.ownerId === auth?.userId

/**
 * What the reader page offers for liking. A guest is offered it on an episode he can read (the click leads to the login).
 * A moderator is not a reader (ТЗ 4.1.2-23), and a locked episode cannot be liked.
 */
function likeAccessOf(episode: EpisodeReadingRow, auth: AuthContext | undefined): LikeAccess {
  if (auth?.role === 'moderator' || !canRead(episode, auth)) {
    return 'unavailable'
  }
  return episode.ownerId === auth?.userId ? 'own_episode' : 'open'
}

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
        likesCount: episode.likesCount,
        // Only a reader has likes (ТЗ 4.1.2-23).
        liked: auth?.role === 'reader' && episode.liked,
        likeAccess: likeAccessOf(episode, auth),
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

    async listLibrary(userId: number, page: number): Promise<ComicListResponse> {
      const { ids, total: pageTotal } = await comics.findLibraryPage(
        userId,
        LIBRARY_PAGE_SIZE,
        (page - 1) * LIBRARY_PAGE_SIZE,
      )
      // A page past the end has no rows to carry the total.
      const total = pageTotal ?? (page > 1 ? await comics.countLibrary(userId) : 0)
      return {
        items: await toComicListItems(await comics.findComicCards(ids), storage),
        page,
        pageSize: LIBRARY_PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / LIBRARY_PAGE_SIZE),
      }
    },

    /** Every episode the reader bought, hidden ones included. */
    async listPurchases(userId: number, page: number): Promise<PurchaseListResponse> {
      const { rows, total: pageTotal } = await comics.findPurchasePage(
        userId,
        LIBRARY_PAGE_SIZE,
        (page - 1) * LIBRARY_PAGE_SIZE,
      )
      const total = pageTotal ?? (page > 1 ? await comics.countPurchases(userId) : 0)
      const items = await Promise.all(
        rows.map(async (row) => ({
          comicId: row.comicId,
          comicTitle: row.comicTitle,
          number: row.number,
          title: row.title,
          previewUrl: await storage.resolveMediaUrl(row.previewKey),
          purchasedAt: row.purchasedAt.toISOString(),
        })),
      )
      return { items, page, pageSize: LIBRARY_PAGE_SIZE, total, totalPages: Math.ceil(total / LIBRARY_PAGE_SIZE) }
    },

    /** Only a published comic that is not hidden can be added; anything else is the same 404. */
    async addToLibrary(userId: number, comicId: number): Promise<LibraryStateResponse> {
      if (!(await comics.addToLibrary(userId, comicId))) {
        throw notFoundError()
      }
      return { inLibrary: true }
    },

    /** Removing what is not there succeeds. A comic that was saved can be removed even after it was hidden. */
    async removeFromLibrary(userId: number, comicId: number): Promise<LibraryStateResponse> {
      if (!(await comics.removeFromLibrary(userId, comicId)) && !(await comics.isPublicComic(comicId))) {
        throw notFoundError()
      }
      return { inLibrary: false }
    },

    /**
     * Sets or changes the reader's rating. Only a published, visible comic can be rated (anything else is the same
     * 404), and not by its own author (403). The library flag of the same row is not touched.
     */
    async setRating(userId: number, comicId: number, rating: number): Promise<RatingResponse> {
      const ownerId = await comics.findPublicComicOwner(comicId)
      if (ownerId === null) {
        throw notFoundError()
      }
      if (ownerId === userId) {
        throw ownComicRatingError()
      }
      // The comic may have been hidden between the two statements.
      if (!(await comics.setRating(userId, comicId, rating))) {
        throw notFoundError()
      }
      return comics.findRatingSummary(userId, comicId)
    },

    /**
     * Removes the rating; removing what is not there succeeds. A rating can be removed also after the comic was hidden,
     * but only by a reader who has a row for it: for anyone else a hidden comic is the same 404 as a missing one.
     */
    async clearRating(userId: number, comicId: number): Promise<RatingResponse> {
      if (!(await comics.clearRating(userId, comicId)) && (await comics.findPublicComicOwner(comicId)) === null) {
        throw notFoundError()
      }
      return comics.findRatingSummary(userId, comicId)
    },

    /**
     * Likes an episode (one like per reader, ТЗ 4.1.5-08). The episode must be visible to the reader (a hidden one
     * only to its buyers; anything else is the same 404), readable by the reader (free, or bought: 403 otherwise), and
     * not the author's own (403). Liking again changes nothing.
     */
    async likeEpisode(userId: number, comicId: number, number: number): Promise<LikeResponse> {
      const episode = await requireEpisode(comicId, number, { userId, role: 'reader' })
      if (episode.ownerId === userId) {
        throw ownEpisodeLikeError()
      }
      if (!canRead(episode, { userId, role: 'reader' })) {
        throw likePurchaseRequiredError()
      }
      // The episode may have been hidden or unpublished between the two statements.
      if (!(await comics.like(userId, episode.episodeId))) {
        throw notFoundError()
      }
      return comics.findLikeSummary(userId, episode.episodeId)
    },

    /**
     * Removes the like; removing what is not there succeeds. A reader who liked an episode can take the like back also
     * after it was hidden or unpublished; for anyone else such an episode is the same 404 as a missing one.
     */
    async unlikeEpisode(userId: number, comicId: number, number: number): Promise<LikeResponse> {
      const episodeId = await comics.findEpisodeId(comicId, number)
      if (episodeId === null) {
        throw notFoundError()
      }
      if (!(await comics.unlike(userId, episodeId))) {
        await requireEpisode(comicId, number, { userId, role: 'reader' })
      }
      return comics.findLikeSummary(userId, episodeId)
    },
  }
}

export type ReaderService = ReturnType<typeof createReaderService>
