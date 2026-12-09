// Catalog, search, comic page and episode reading: query validation and response shapes used by the API and the client.
import * as z from 'zod'
import type { LibraryState } from './library.js'
import type { LikeAccess } from './like.js'
import type { RatingAccess } from './rating.js'

export const COMICS_PAGE_SIZE = 20
export const EPISODES_PAGE_SIZE = 10
export const SEARCH_QUERY_MAX_LENGTH = 100
// Keeps OFFSET small; nobody pages through ten thousand pages.
export const MAX_PAGE = 10_000
// Largest value of a PostgreSQL integer column. Larger ids cannot exist.
export const MAX_ID = 2_147_483_647

export const COMIC_SORTS = ['relevance', 'newest', 'popular'] as const
export type ComicSort = (typeof COMIC_SORTS)[number]

export const CATALOG_MESSAGES = {
  queryTooLong: 'Пошуковий запит занадто довгий (не більше 100 символів)',
  genreInvalid: 'Оберіть жанр зі списку',
  sortInvalid: 'Невідомий порядок сортування',
  sortNeedsQuery: 'Сортування за релевантністю доступне лише разом із пошуковим запитом',
  pageInvalid: 'Номер сторінки має бути додатним цілим числом',
} as const

/** The "page" query parameter of every paged list. */
export const pageSchema = z.coerce
  .number({ error: CATALOG_MESSAGES.pageInvalid })
  .int({ error: CATALOG_MESSAGES.pageInvalid })
  .min(1, { error: CATALOG_MESSAGES.pageInvalid })
  .max(MAX_PAGE, { error: CATALOG_MESSAGES.pageInvalid })
  .default(1)

/** Query string of GET /api/comics. An empty "q" counts as no text; the default sort depends on whether there is text. */
export const comicListQuerySchema = z
  .object({
    q: z
      .string({ error: CATALOG_MESSAGES.queryTooLong })
      .trim()
      .max(SEARCH_QUERY_MAX_LENGTH, { error: CATALOG_MESSAGES.queryTooLong })
      .optional()
      .transform((value) => value || undefined),
    genre: z.coerce
      .number({ error: CATALOG_MESSAGES.genreInvalid })
      .int({ error: CATALOG_MESSAGES.genreInvalid })
      .min(1, { error: CATALOG_MESSAGES.genreInvalid })
      .max(MAX_ID, { error: CATALOG_MESSAGES.genreInvalid })
      .optional(),
    sort: z.enum(COMIC_SORTS, { error: CATALOG_MESSAGES.sortInvalid }).optional(),
    page: pageSchema,
  })
  .refine((query) => query.sort !== 'relevance' || query.q !== undefined, {
    error: CATALOG_MESSAGES.sortNeedsQuery,
    path: ['sort'],
  })
  .transform((query) => ({ ...query, sort: query.sort ?? (query.q === undefined ? 'newest' : 'relevance') }))

export type ComicListQuery = z.output<typeof comicListQuerySchema>

export const episodeListQuerySchema = z.object({ page: pageSchema })

export type EpisodeListQuery = z.output<typeof episodeListQuerySchema>

export interface GenreDto {
  id: number
  name: string
}

export interface PageInfo {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface ComicListItem {
  id: number
  title: string
  coverUrl: string | null
  genres: GenreDto[]
  /** Names from the credits of the comic, in the order they were added. */
  authors: string[]
  /** Null when nobody has rated the comic yet. */
  averageRating: number | null
}

export interface ComicListResponse extends PageInfo {
  items: ComicListItem[]
}

export interface ComicCreditDto {
  name: string
  role: string
}

/** Public part of the owner's profile, shown in the «Про автора» block. */
export interface AuthorProfileDto {
  nickname: string
  avatarUrl: string | null
  bio: string | null
  /** Valid http(s) links only. */
  socialLinks: string[]
}

export interface ComicDetail {
  id: number
  title: string
  synopsis: string
  coverUrl: string | null
  genres: GenreDto[]
  credits: ComicCreditDto[]
  averageRating: number | null
  ratingsCount: number
  /** The viewer's own rating; always null for a guest and for a moderator. */
  myRating: number | null
  /** Depends on who is asking; see RatingAccess. */
  ratingAccess: RatingAccess
  viewsCount: number
  /** Episodes the current user can see in the list. */
  episodesCount: number
  author: AuthorProfileDto
  /** Depends on who is asking; see LibraryState. */
  libraryState: LibraryState
}

export type EpisodeAccess = 'free' | 'paid'

export interface EpisodeListItem {
  number: number
  title: string
  previewUrl: string | null
  /** ISO time: the planned publication time if set, otherwise the creation time. */
  publishedAt: string
  likesCount: number
  /** True when the signed-in reader likes the episode. Always false for guests. */
  liked: boolean
  access: EpisodeAccess
  /** Coins; null for free episodes. */
  price: number | null
  /** True when the current user bought the episode. Always false for guests. */
  purchased: boolean
}

export interface EpisodeListResponse extends PageInfo {
  items: EpisodeListItem[]
}

export const LOCK_REASONS = ['login_required', 'purchase_required', 'moderator_cannot_purchase'] as const
export type LockReason = (typeof LOCK_REASONS)[number]

export interface EpisodePageDto {
  pageNumber: number
  /** Temporary signed link, valid for at most 15 minutes. */
  url: string
}

export interface EpisodeMeta {
  comicId: number
  comicTitle: string
  number: number
  title: string
  access: EpisodeAccess
  price: number | null
  /** Nearest episodes the current user can see; null at the ends. */
  prevNumber: number | null
  nextNumber: number | null
  likesCount: number
  /** The viewer's own like; always false for a guest and for a moderator. */
  liked: boolean
  /** Depends on who is asking; see LikeAccess. */
  likeAccess: LikeAccess
}

/** What the lock panel and the purchase window show instead of the pages. No page links are ever included. */
export interface LockedEpisodeDetails {
  locked: true
  lockReason: LockReason
  pageCount: number
  /** The preview shown in the episode list. */
  previewUrl: string | null
}

/** A locked episode answers 200 as well: the client needs the title, the price and the neighbours to draw the panel. */
export type EpisodeReadResponse = EpisodeMeta & ({ locked: false; pages: EpisodePageDto[] } | LockedEpisodeDetails)

export interface ViewResponse {
  /** False when the view was not counted (seen in the last 24 hours, moderator, locked episode). */
  counted: boolean
}
