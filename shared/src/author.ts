// Author cabinet: projects, episodes and their upload. Used by the API and the client.
import * as z from 'zod'
import { CONTENT_MESSAGES, titleSchema } from './content.js'
import type { ComicFields } from './content.js'
import type { ComicCreditDto, EpisodeAccess, GenreDto } from './catalog.js'
import type { EpisodeStatus } from './enums.js'
import { EPISODE_PRICE_MAX, EPISODE_PRICE_MIN } from './finance.js'

export const EPISODE_ACCESS_TYPES = ['free', 'paid'] as const

/** Clock difference between a browser and the server that is not held against an author's «now». */
export const PUBLISH_AT_TOLERANCE_MS = 60_000

export const EPISODE_STATUS_LABELS: Record<EpisodeStatus, string> = {
  draft: 'Чернетка',
  on_moderation: 'На модерації',
  approved: 'Схвалено',
  published: 'Опубліковано',
  returned: 'Повернено на доопрацювання',
  rejected: 'Відхилено',
}

export const COMIC_STATUS_LABELS = { draft: 'Чернетка', published: 'Опубліковано' } as const
export type ComicStatus = keyof typeof COMIC_STATUS_LABELS

export const AUTHOR_MESSAGES = {
  comicLocked: 'Проєкт можна редагувати лише доти, доки він є чернеткою й жоден його епізод не на модерації',
  episodeReadOnly: 'Цей епізод не можна редагувати: він на модерації або відхилений',
  publishedEditLater:
    'Редагування опублікованого вмісту стане доступним пізніше. Зараз можна змінити лише вартість епізоду',
  episodeRejected: 'Відхилений епізод не можна подати повторно. Створіть новий епізод або видаліть цей',
  authorRequired: 'Спершу активуйте авторський профіль',
  pageLimit: 'В епізоді може бути не більше 200 сторінок',
  deleteOnModeration: 'Епізод на модерації: його не можна видалити, доки модератор не ухвалить рішення',
  deleteComicOnModeration: 'Один з епізодів проєкту на модерації: проєкт не можна видалити, доки модератор не ухвалить рішення',
  restoreRejected: 'Епізод відхилено модератором, тому його не можна відновити',
} as const

/**
 * A hidden episode comes back only when the AUTHOR hid it. A rejected one is final (it cannot be resubmitted, ТЗ 4.1.5),
 * so it stays hidden; the status tells the two cases apart because the only thing that hides an episode is the
 * author's own delete.
 */
export const canRestoreEpisode = (status: EpisodeStatus): boolean => status !== 'rejected'

// --- Episode fields ---------------------------------------------------------------------------------------------

/** The reason a pair of access type and price is wrong, or null. Free means no price, paid means 1-100 coins. */
export function checkEpisodeAccess(accessType: EpisodeAccess, price: number | null | undefined): string | null {
  if (accessType === 'free') {
    return price === null || price === undefined ? null : CONTENT_MESSAGES.priceForbidden
  }
  if (price === null || price === undefined) {
    return CONTENT_MESSAGES.priceRequired
  }
  return Number.isInteger(price) && price >= EPISODE_PRICE_MIN && price <= EPISODE_PRICE_MAX
    ? null
    : CONTENT_MESSAGES.priceInvalid
}

const accessTypeSchema = z.enum(EPISODE_ACCESS_TYPES, { error: CONTENT_MESSAGES.accessInvalid })

const priceSchema = z
  .number({ error: CONTENT_MESSAGES.priceInvalid })
  .int({ error: CONTENT_MESSAGES.priceInvalid })
  .min(EPISODE_PRICE_MIN, { error: CONTENT_MESSAGES.priceInvalid })
  .max(EPISODE_PRICE_MAX, { error: CONTENT_MESSAGES.priceInvalid })
  .nullable()
  .optional()

// An ISO time with a zone ("2026-12-01T10:00:00.000Z"): what Date#toISOString() gives.
const publishAtSchema = z.iso.datetime({ offset: true, error: CONTENT_MESSAGES.publishAtInvalid }).nullable().optional()

/** Body of POST /api/author/comics/:comicId/episodes. */
export const episodeFieldsSchema = z
  .object({ title: titleSchema, accessType: accessTypeSchema, price: priceSchema, publishAt: publishAtSchema })
  .superRefine((value, context) => {
    const problem = checkEpisodeAccess(value.accessType, value.price)
    if (problem) {
      context.addIssue({ code: 'custom', message: problem, path: ['price'] })
    }
  })

/** Body of PATCH /api/author/episodes/:id. Missing fields stay as they are; the result is checked as a whole. */
export const episodePatchSchema = z.object({
  title: titleSchema.optional(),
  accessType: accessTypeSchema.optional(),
  price: priceSchema,
  publishAt: publishAtSchema,
})

export type EpisodeFieldsInput = z.input<typeof episodeFieldsSchema>
export type EpisodePatchInput = z.input<typeof episodePatchSchema>

/** True when the time is in the past (a small clock difference is forgiven). */
export const isPublishAtInPast = (publishAt: string, now: number = Date.now()): boolean =>
  Date.parse(publishAt) < now - PUBLISH_AT_TOLERANCE_MS

/** How far ahead a publication date may be set: this many calendar months from now. */
export const PUBLISH_AT_MAX_MONTHS = 6

/**
 * `from` plus whole calendar months, in UTC (the client and the server must agree on the instant). A day that the
 * target month does not have becomes its last day: 31 August + 6 months is 28 (or 29) February, not 3 March.
 */
export function addCalendarMonths(from: number, months: number): number {
  const date = new Date(from)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, lastDay))
  return date.getTime()
}

/** The latest instant a publication date may have right now (ms since the epoch). */
export const publishAtLimit = (now: number = Date.now()): number => addCalendarMonths(now, PUBLISH_AT_MAX_MONTHS)

/** True when the time is more than six months ahead (the same small clock difference is forgiven). */
export const isPublishAtTooFar = (publishAt: string, now: number = Date.now()): boolean =>
  Date.parse(publishAt) > publishAtLimit(now) + PUBLISH_AT_TOLERANCE_MS

/**
 * The reason a date that is being SET now is not acceptable, or null. A date that an episode has already is not
 * checked again: it may have passed since it was typed (the episode is published or waits for the publication job).
 */
export function publishAtProblem(publishAt: string, now: number = Date.now()): string | null {
  if (isPublishAtInPast(publishAt, now)) return CONTENT_MESSAGES.publishAtPast
  if (isPublishAtTooFar(publishAt, now)) return CONTENT_MESSAGES.publishAtTooFar
  return null
}

// --- Response shapes --------------------------------------------------------------------------------------------

/** The last answer of the moderator, shown to the author with the comment (ТЗ 4.5.2-03). */
export interface VerdictSummary {
  action: 'approved' | 'returned' | 'rejected'
  comment: string | null
  /** ISO time. */
  createdAt: string
}

/**
 * What the form allows: 'full' in a draft and after a return, 'price_only' for an approved or published episode,
 * 'read_only' on moderation and after a rejection.
 */
export type EpisodeEditMode = 'full' | 'price_only' | 'read_only'

export interface AuthorEpisodeItem {
  id: number
  number: number
  title: string
  status: EpisodeStatus
  access: EpisodeAccess
  price: number | null
  /** ISO time or null. */
  publishAt: string | null
  previewUrl: string | null
  pageCount: number
  viewsCount: number
  editMode: EpisodeEditMode
  /** True when deleting hides the episode instead of removing it (it was bought, or a moderator ruled on it). */
  willHide: boolean
  /** Only for returned and rejected episodes. */
  lastVerdict: VerdictSummary | null
}

/** An episode the author deleted while it had been bought or ruled on: hidden, listed apart, restorable unless rejected. */
export interface AuthorHiddenEpisodeItem {
  id: number
  /** The stored number: gaps in the numbering of a project stay (1, 3, 4). */
  number: number
  title: string
  status: EpisodeStatus
  restorable: boolean
}

export interface AuthorComicItem {
  id: number
  title: string
  status: ComicStatus
  coverUrl: string | null
  willHide: boolean
  /** False once the project is published or any of its episodes is on moderation. */
  editable: boolean
  episodes: AuthorEpisodeItem[]
  hiddenEpisodes: AuthorHiddenEpisodeItem[]
}

export interface AuthorComicsResponse {
  comics: AuthorComicItem[]
}

export interface AuthorComicDetail extends Omit<ComicFields, 'genreIds' | 'credits'> {
  id: number
  status: ComicStatus
  coverUrl: string | null
  genres: GenreDto[]
  credits: ComicCreditDto[]
  editable: boolean
}

export interface AuthorPageDto {
  id: number
  pageNumber: number
  /** Signed link for the editing form, valid for at most 15 minutes. */
  url: string
}

export interface AuthorEpisodeDetail {
  id: number
  comicId: number
  comicTitle: string
  number: number
  title: string
  status: EpisodeStatus
  access: EpisodeAccess
  price: number | null
  publishAt: string | null
  previewUrl: string | null
  pages: AuthorPageDto[]
  editMode: EpisodeEditMode
  /** Why «Подати на модерацію» is not available; empty when it is. */
  submitIssues: string[]
  lastVerdict: VerdictSummary | null
}

export interface ActivateAuthorResponse {
  isAuthor: true
  /** False when the profile already existed. */
  created: boolean
}

export interface DeleteResponse {
  /** 'deleted': removed for good; 'hidden': kept for the readers who bought it, but no longer listed. */
  result: 'deleted' | 'hidden'
}

export interface RestoreResponse {
  status: EpisodeStatus
}

export interface PageUploadResponse {
  page: AuthorPageDto
  pageCount: number
}

export interface PagesResponse {
  pages: AuthorPageDto[]
}

export interface EpisodeCreatedResponse {
  id: number
  number: number
}

export interface SubmitResponse {
  status: EpisodeStatus
}
