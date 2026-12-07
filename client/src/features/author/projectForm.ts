// The project form: values, rules and small helpers. The rules are the shared schemas, the same as on the server.
import { COVER_MAX_BYTES, IMAGE_EXTENSIONS, MAX_CREDITS, MAX_GENRES, MEDIA_MESSAGES, comicFieldsSchema } from '@mataink/shared'
import type { ComicFields } from '@mataink/shared'

export interface CreditValues {
  name: string
  role: string
}

export interface ProjectValues {
  title: string
  synopsis: string
  genreIds: number[]
  credits: CreditValues[]
}

export type ProjectErrors = Partial<Record<'title' | 'synopsis' | 'genreIds' | 'credits' | 'cover', string>>

/** The roles offered in the list; anything else is typed by hand (up to 50 characters). */
export const CREDIT_ROLE_PRESETS = ['Сценарист', 'Художник', 'Колорист', 'Леттерер', 'Автор'] as const

export const emptyProject = (): ProjectValues => ({
  title: '',
  synopsis: '',
  genreIds: [],
  credits: [{ name: '', role: CREDIT_ROLE_PRESETS[0] }],
})

/** Adds the genre, or removes it when it is chosen already. A fourth genre is not added. */
export function toggleGenre(ids: readonly number[], id: number): number[] {
  if (ids.includes(id)) return ids.filter((value) => value !== id)
  return ids.length >= MAX_GENRES ? [...ids] : [...ids, id]
}

export const canAddCredit = (credits: readonly CreditValues[]): boolean => credits.length < MAX_CREDITS

/** What the server receives: empty rows are dropped, the rest is trimmed by the schema. */
export function toComicFields(values: ProjectValues): unknown {
  return {
    title: values.title,
    synopsis: values.synopsis,
    genreIds: values.genreIds,
    credits: values.credits.filter((credit) => credit.name.trim() !== ''),
  }
}

export function validateProject(values: ProjectValues): { errors: ProjectErrors; fields: ComicFields | null } {
  const result = comicFieldsSchema.safeParse(toComicFields(values))
  if (result.success) return { errors: {}, fields: result.data }
  const errors: ProjectErrors = {}
  for (const issue of result.error.issues) {
    const field = issue.path[0]
    if (field === 'title' || field === 'synopsis' || field === 'genreIds' || field === 'credits') {
      errors[field] ??= issue.message
    }
  }
  return { errors, fields: null }
}

/** The cover is checked before it is sent; the server checks the content and the width again. */
export function validateCover(file: { name: string; size: number }): string | null {
  const dot = file.name.lastIndexOf('.')
  const extension = dot < 0 ? '' : file.name.slice(dot).toLowerCase()
  if (!(IMAGE_EXTENSIONS as readonly string[]).includes(extension)) return MEDIA_MESSAGES.imageTypeUnsupported
  if (file.size === 0) return MEDIA_MESSAGES.fileRequired
  return file.size > COVER_MAX_BYTES ? MEDIA_MESSAGES.coverTooLarge : null
}

export const hasProjectErrors = (errors: ProjectErrors): boolean => Object.keys(errors).length > 0
