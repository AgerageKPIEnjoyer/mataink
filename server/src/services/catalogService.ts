// Catalog, search, comic page and episode list for guests and readers (ТЗ 4.1.3-01 .. 4.1.3-03).
import { COMICS_PAGE_SIZE, EPISODES_PAGE_SIZE, parseSocialLinks } from '@mataink/shared'
import type {
  ComicDetail,
  ComicListItem,
  ComicListQuery,
  ComicListResponse,
  EpisodeListQuery,
  EpisodeListResponse,
  GenreDto,
  RatingAccess,
} from '@mataink/shared'
import { notFoundError } from '../errors.js'
import type { TransactionRunner } from '../db/transaction.js'
import type { Logger } from '../logger.js'
import type { ComicAccess, ComicListRow, ComicRepository } from '../repositories/comicRepository.js'
import { createCatalogAuthoring } from './catalogAuthoring.js'
import type { StorageService } from './storageService.js'
import type { AuthContext } from './tokens.js'

const totalPages = (total: number, pageSize: number): number => Math.ceil(total / pageSize)

/** The cards of the catalog and of the library, in the order given. */
export const toComicListItems = (cards: ComicListRow[], storage: StorageService): Promise<ComicListItem[]> =>
  Promise.all(
    cards.map(async (card) => ({
      id: card.id,
      title: card.title,
      coverUrl: await storage.resolveMediaUrl(card.coverUrl),
      genres: card.genres,
      authors: card.authors,
      averageRating: card.averageRating,
    })),
  )

/**
 * What the comic page offers for rating. A guest is offered it (the click leads to the login). A moderator is not a
 * reader (ТЗ 4.1.2-23), and a hidden comic ('purchased_only', seen only by its buyers) cannot be rated any more.
 */
export function ratingAccessOf(auth: AuthContext | undefined, access: ComicAccess, ownerId: number): RatingAccess {
  if (auth?.role === 'moderator' || access !== 'full') {
    return 'unavailable'
  }
  return auth?.userId === ownerId ? 'own_comic' : 'open'
}

export interface CatalogServiceDependencies {
  comics: ComicRepository
  storage: StorageService
  runInTransaction: TransactionRunner
  logger: Logger
}

export function createCatalogService({ comics, storage, runInTransaction, logger }: CatalogServiceDependencies) {
  /** How the viewer may see the comic; a missing, draft or hidden comic is the same 404. */
  async function requireComicAccess(comicId: number, auth: AuthContext | undefined): Promise<ComicAccess> {
    const access = await comics.findComicAccess(comicId, auth?.userId ?? null)
    if (!access) {
      throw notFoundError()
    }
    return access
  }

  return {
    // The author's projects and episodes: see catalogAuthoring.ts.
    ...createCatalogAuthoring({ comics, storage, runInTransaction, logger }),

    listGenres(): Promise<GenreDto[]> {
      return comics.listGenres()
    },

    async listComics(query: ComicListQuery): Promise<ComicListResponse> {
      const { ids, total: pageTotal } = await comics.findCatalogPage({
        q: query.q,
        genre: query.genre,
        sort: query.sort,
        limit: COMICS_PAGE_SIZE,
        offset: (query.page - 1) * COMICS_PAGE_SIZE,
      })
      // A page past the end has no rows to carry the total.
      const total = pageTotal ?? (query.page > 1 ? await comics.countCatalog(query.q, query.genre) : 0)
      const cards = await comics.findComicCards(ids)
      const items = await toComicListItems(cards, storage)
      return {
        items,
        page: query.page,
        pageSize: COMICS_PAGE_SIZE,
        total,
        totalPages: totalPages(total, COMICS_PAGE_SIZE),
      }
    },

    async getComic(comicId: number, auth: AuthContext | undefined): Promise<ComicDetail> {
      const access = await requireComicAccess(comicId, auth)
      const comic = await comics.findComicDetail(comicId)
      if (!comic) {
        throw notFoundError()
      }
      const [coverUrl, avatarUrl, episodesCount, inLibrary, myRating] = await Promise.all([
        storage.resolveMediaUrl(comic.coverUrl),
        storage.resolveMediaUrl(comic.authorAvatar),
        comics.countEpisodes(comicId, auth?.userId ?? null, access),
        // Only a reader has a library and a rating (ТЗ 4.1.2-23).
        auth?.role === 'reader' ? comics.isInLibrary(auth.userId, comicId) : false,
        auth?.role === 'reader' ? comics.findOwnRating(auth.userId, comicId) : null,
      ])
      return {
        id: comic.id,
        title: comic.title,
        synopsis: comic.synopsis,
        coverUrl,
        genres: comic.genres,
        credits: comic.credits,
        averageRating: comic.averageRating,
        ratingsCount: comic.ratingsCount,
        myRating,
        ratingAccess: ratingAccessOf(auth, access, comic.ownerId),
        viewsCount: comic.viewsCount,
        episodesCount,
        author: {
          nickname: comic.authorNickname,
          avatarUrl,
          bio: comic.authorBio,
          socialLinks: parseSocialLinks(comic.authorSocialLinks),
        },
        // 'purchased_only' is a hidden comic: it cannot be added, but what was saved before can be removed.
        libraryState: inLibrary ? 'added' : access === 'full' ? 'not_added' : 'unavailable',
      }
    },

    async listEpisodes(
      comicId: number,
      auth: AuthContext | undefined,
      query: EpisodeListQuery,
    ): Promise<EpisodeListResponse> {
      const access = await requireComicAccess(comicId, auth)
      const userId = auth?.userId ?? null
      const [total, rows] = await Promise.all([
        comics.countEpisodes(comicId, userId, access),
        comics.listEpisodes(comicId, userId, access, EPISODES_PAGE_SIZE, (query.page - 1) * EPISODES_PAGE_SIZE),
      ])
      const items = await Promise.all(
        rows.map(async (row) => ({
          number: row.number,
          title: row.title,
          previewUrl: await storage.resolveMediaUrl(row.previewUrl),
          publishedAt: row.publishedAt.toISOString(),
          likesCount: row.likesCount,
          // Only a reader has likes (ТЗ 4.1.2-23).
          liked: auth?.role === 'reader' && row.liked,
          access: row.access,
          price: row.price,
          purchased: row.purchased,
        })),
      )
      return {
        items,
        page: query.page,
        pageSize: EPISODES_PAGE_SIZE,
        total,
        totalPages: totalPages(total, EPISODES_PAGE_SIZE),
      }
    },
  }
}

export type CatalogService = ReturnType<typeof createCatalogService>
