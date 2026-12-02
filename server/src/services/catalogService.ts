// Catalog, search, comic page and episode list for guests and readers (ТЗ 4.1.3-01 .. 4.1.3-03).
import { COMICS_PAGE_SIZE, EPISODES_PAGE_SIZE } from '@mataink/shared'
import type {
  ComicDetail,
  ComicListQuery,
  ComicListResponse,
  EpisodeListQuery,
  EpisodeListResponse,
  GenreDto,
} from '@mataink/shared'
import { notFoundError } from '../errors.js'
import type { ComicAccess, ComicRepository } from '../repositories/comicRepository.js'
import type { StorageService } from './storageService.js'
import type { AuthContext } from './tokens.js'

const MAX_SOCIAL_LINKS = 5

/**
 * The profile stores social links as free text. Only valid http(s) addresses are passed on, separated by
 * whitespace, commas or semicolons; anything else (javascript: links, plain words) is dropped.
 */
export function parseSocialLinks(text: string | null): string[] {
  const links = new Set<string>()
  for (const part of text?.split(/[\s,;]+/) ?? []) {
    try {
      const url = new URL(part)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        links.add(url.href)
      }
    } catch {
      // Not an address.
    }
  }
  return [...links].slice(0, MAX_SOCIAL_LINKS)
}

const totalPages = (total: number, pageSize: number): number => Math.ceil(total / pageSize)

export interface CatalogServiceDependencies {
  comics: ComicRepository
  storage: StorageService
}

export function createCatalogService({ comics, storage }: CatalogServiceDependencies) {
  /** How the viewer may see the comic; a missing, draft or hidden comic is the same 404. */
  async function requireComicAccess(comicId: number, auth: AuthContext | undefined): Promise<ComicAccess> {
    const access = await comics.findComicAccess(comicId, auth?.userId ?? null)
    if (!access) {
      throw notFoundError()
    }
    return access
  }

  return {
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
      const items = await Promise.all(
        cards.map(async (card) => ({
          id: card.id,
          title: card.title,
          coverUrl: await storage.resolveMediaUrl(card.coverUrl),
          genres: card.genres,
          authors: card.authors,
          averageRating: card.averageRating,
        })),
      )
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
      const [coverUrl, avatarUrl, episodesCount] = await Promise.all([
        storage.resolveMediaUrl(comic.coverUrl),
        storage.resolveMediaUrl(comic.authorAvatar),
        comics.countEpisodes(comicId, auth?.userId ?? null, access),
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
        viewsCount: comic.viewsCount,
        episodesCount,
        author: {
          nickname: comic.authorNickname,
          avatarUrl,
          bio: comic.authorBio,
          socialLinks: parseSocialLinks(comic.authorSocialLinks),
        },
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
