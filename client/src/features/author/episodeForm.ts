// The episode form: values, conversion of the date and the price, and the rules (shared with the server).
import { CONTENT_MESSAGES, episodeFieldsSchema, isPublishAtInPast, titleSchema } from '@mataink/shared'
import type { EpisodeAccess, EpisodeFieldsInput } from '@mataink/shared'

export interface EpisodeValues {
  title: string
  accessType: EpisodeAccess
  /** Typed text; empty for a free episode. */
  price: string
  /** The value of <input type="datetime-local">: "2026-12-31T18:30" in the author's own time zone, or empty. */
  publishAt: string
}

export type EpisodeErrors = Partial<Record<'title' | 'price' | 'publishAt' | 'accessType', string>>

export const emptyEpisode = (): EpisodeValues => ({ title: '', accessType: 'free', price: '', publishAt: '' })

/** "2026-12-31T18:30" (local time) -> ISO in UTC; null when it is empty or not a date. */
export function localToIso(local: string): string | null {
  if (local.trim() === '') return null
  const date = new Date(local)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

const two = (value: number): string => String(value).padStart(2, '0')

/** ISO -> the value of datetime-local in the local time zone. */
export function isoToLocal(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}

/** The typed price as a number; NaN for text that is not a whole number, so the schema refuses it. */
export function parsePrice(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
}

export function toEpisodeRequest(values: EpisodeValues): EpisodeFieldsInput {
  return {
    title: values.title,
    accessType: values.accessType,
    price: values.accessType === 'free' ? null : parsePrice(values.price),
    publishAt: localToIso(values.publishAt),
  }
}

/**
 * `storedPublishAt` is the date the episode already has: it may lie in the past (it was fine when it was typed) and is
 * accepted as long as it is not changed.
 */
export function validateEpisode(
  values: EpisodeValues,
  storedPublishAt: string | null = null,
): { errors: EpisodeErrors; request: EpisodeFieldsInput | null } {
  const request = toEpisodeRequest(values)
  const result = episodeFieldsSchema.safeParse(request)
  const errors: EpisodeErrors = {}
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0]
      if (field === 'title' || field === 'price' || field === 'publishAt' || field === 'accessType') {
        errors[field] ??= issue.message
      }
    }
  }
  // A date that cannot be read stays a text on the screen; the schema only sees null, so it is pointed out here.
  if (values.publishAt.trim() !== '' && request.publishAt === null) {
    errors.publishAt = CONTENT_MESSAGES.publishAtInvalid
  }
  const publishAt = request.publishAt
  const unchanged = publishAt !== null && publishAt !== undefined && Date.parse(publishAt) === Date.parse(storedPublishAt ?? '')
  if (publishAt && !unchanged && !errors.publishAt && isPublishAtInPast(publishAt)) {
    errors.publishAt = CONTENT_MESSAGES.publishAtPast
  }
  return { errors, request: Object.keys(errors).length === 0 ? request : null }
}

export const validateEpisodeTitle = (title: string): string | null => {
  const result = titleSchema.safeParse(title)
  return result.success ? null : (result.error.issues[0]?.message ?? null)
}
