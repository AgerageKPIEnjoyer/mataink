// Text rules of projects and episodes (ТЗ 4.5.1-03, 4.5.1-04), used by the API and by the client forms.
import * as z from 'zod'

export const TITLE_MAX_LENGTH = 100
export const SYNOPSIS_MAX_LENGTH = 2000
export const MIN_GENRES = 1
export const MAX_GENRES = 3
export const MAX_CREDITS = 20
export const CREDIT_NAME_MAX_LENGTH = 100
export const CREDIT_ROLE_MAX_LENGTH = 50
export const BIO_MAX_LENGTH = 1000
export const SOCIAL_LINKS_MAX_LENGTH = 500
export const MAX_SOCIAL_LINKS = 5
export const MODERATION_COMMENT_MAX_LENGTH = 2000

export const CONTENT_MESSAGES = {
  titleRequired: 'Введіть назву',
  titleTooLong: 'Назва занадто довга (не більше 100 символів)',
  synopsisTooLong: 'Анотація занадто довга (не більше 2000 символів)',
  synopsisRequired: 'Додайте анотацію, щоб подати твір на модерацію',
  charset:
    'Дозволені лише літери української та англійської абеток, цифри, пробіли та розділові знаки. Емодзі й інші символи не допускаються',
  coverRequired: 'Додайте обкладинку проєкту',
  genresInvalid: 'Оберіть від 1 до 3 жанрів зі списку',
  creditsInvalid: 'Додайте принаймні одного автора (не більше 20)',
  creditNameRequired: 'Введіть ім’я автора',
  creditNameTooLong: 'Ім’я автора занадто довге (не більше 100 символів)',
  creditRoleRequired: 'Вкажіть роль автора',
  creditRoleTooLong: 'Роль занадто довга (не більше 50 символів)',
  creditChars: 'Ім’я та роль не можуть містити керівних символів',
  accessInvalid: 'Оберіть тип доступу: безкоштовний або платний',
  priceRequired: 'Для платного епізоду вкажіть вартість від 1 до 100 монет',
  priceForbidden: 'Безкоштовний епізод не має вартості',
  priceInvalid: 'Вартість має бути цілим числом від 1 до 100',
  publishAtInvalid: 'Вкажіть коректну дату й час публікації',
  publishAtPast: 'Дата публікації не може бути в минулому',
  publishAtTooFar: 'Дата публікації не може бути пізніше ніж через 6 місяців від сьогодні',
  commentRequired: 'Коментар обов’язковий для повернення та відхилення',
  commentTooLong: 'Коментар занадто довгий (не більше 2000 символів)',
  commentChars: 'Коментар не може містити керівних символів',
} as const

// Letters of the Ukrainian alphabet only (no Russian ё ъ ы э) and of the English one.
const LETTERS = 'A-Za-zА-ЩЬЮЯЄІЇҐа-щьюяєіїґ'
const DIGITS = '0-9'
// Apostrophes of Ukrainian words: ' ’ ‘ ʼ (U+02BC is a letter for Unicode, so it is listed explicitly).
const APOSTROPHES = "'’‘ʼ"
// Punctuation, and also № and + («Том №2», «C++»). Emoji, < > = $ ^ ` | ~ and other symbols are not allowed.
const PUNCTUATION = '.,:;!?…\\-‐‑–—()\\[\\]{}"«»„“”‚/\\\\&@#%*_№+'
const SPACES = '  '

const SINGLE_LINE = new RegExp(`^[${LETTERS}${DIGITS}${APOSTROPHES}${PUNCTUATION}${SPACES}]*$`, 'u')
const MULTI_LINE = new RegExp(`^[${LETTERS}${DIGITS}${APOSTROPHES}${PUNCTUATION}${SPACES}\\n]*$`, 'u')

/** Composed characters, and the same line ending for every browser. */
export const normalizeText = (value: string): string => value.normalize('NFC').replace(/\r\n?/g, '\n')

export const isAllowedTitleText = (text: string): boolean => SINGLE_LINE.test(text)
export const isAllowedSynopsisText = (text: string): boolean => MULTI_LINE.test(text)

/** Number of characters as a person counts them. */
export const characterCount = (text: string): number => [...text].length

/** Title of a project or an episode: one line, 1-100 characters, letters, digits, spaces and punctuation. */
export const titleSchema = z
  .string({ error: CONTENT_MESSAGES.titleRequired })
  .transform((value) => normalizeText(value).trim())
  .pipe(
    z
      .string()
      .min(1, { error: CONTENT_MESSAGES.titleRequired, abort: true })
      .refine((value) => characterCount(value) <= TITLE_MAX_LENGTH, { error: CONTENT_MESSAGES.titleTooLong, abort: true })
      .refine(isAllowedTitleText, { error: CONTENT_MESSAGES.charset }),
  )

/** Annotation of a project. May be empty in a draft; submitting for moderation requires text (see the API). */
export const synopsisSchema = z
  .string({ error: CONTENT_MESSAGES.synopsisTooLong })
  .transform((value) => normalizeText(value).trim())
  .pipe(
    z
      .string()
      .refine((value) => characterCount(value) <= SYNOPSIS_MAX_LENGTH, {
        error: CONTENT_MESSAGES.synopsisTooLong,
        abort: true,
      })
      .refine(isAllowedSynopsisText, { error: CONTENT_MESSAGES.charset }),
  )

// Control characters (also line breaks and tabs) have no place in a name.
const CONTROL_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}]/u

const creditText = (required: string, tooLong: string, max: number) =>
  z
    .string({ error: required })
    .transform((value) => value.normalize('NFC').trim())
    .pipe(
      z
        .string()
        .min(1, { error: required, abort: true })
        .refine((value) => characterCount(value) <= max, { error: tooLong, abort: true })
        .refine((value) => !CONTROL_CHARACTERS.test(value), { error: CONTENT_MESSAGES.creditChars }),
    )

export const creditSchema = z.object({
  name: creditText(CONTENT_MESSAGES.creditNameRequired, CONTENT_MESSAGES.creditNameTooLong, CREDIT_NAME_MAX_LENGTH),
  role: creditText(CONTENT_MESSAGES.creditRoleRequired, CONTENT_MESSAGES.creditRoleTooLong, CREDIT_ROLE_MAX_LENGTH),
})

/** Genre ids chosen from the handbook: 1-3 different ones. Whether they exist is checked by the database. */
export const genreIdsSchema = z
  .array(z.number().int().min(1).max(2_147_483_647), { error: CONTENT_MESSAGES.genresInvalid })
  .min(MIN_GENRES, { error: CONTENT_MESSAGES.genresInvalid })
  .max(MAX_GENRES, { error: CONTENT_MESSAGES.genresInvalid })
  .refine((ids) => new Set(ids).size === ids.length, { error: CONTENT_MESSAGES.genresInvalid })

export const creditsSchema = z
  .array(creditSchema, { error: CONTENT_MESSAGES.creditsInvalid })
  .min(1, { error: CONTENT_MESSAGES.creditsInvalid })
  .max(MAX_CREDITS, { error: CONTENT_MESSAGES.creditsInvalid })

/** The part of the project that is typed by the author (the cover is a separate file). */
export const comicFieldsSchema = z.object({
  title: titleSchema,
  synopsis: synopsisSchema,
  genreIds: genreIdsSchema,
  credits: creditsSchema,
})

export type ComicFields = z.output<typeof comicFieldsSchema>
export type ComicFieldsInput = z.input<typeof comicFieldsSchema>

// Every control character except the line break and the tab. A NUL, for one, cannot be stored by PostgreSQL at all.
const FORBIDDEN_IN_COMMENT = /[^\P{Cc}\n\t]/u

/** Comment of a verdict. Required for «повернути» and «відхилити» (checked together with the action). */
export const moderationCommentSchema = z
  .string({ error: CONTENT_MESSAGES.commentTooLong })
  .transform((value) => normalizeText(value).trim())
  .refine((value) => characterCount(value) <= MODERATION_COMMENT_MAX_LENGTH, { error: CONTENT_MESSAGES.commentTooLong })
  .refine((value) => !FORBIDDEN_IN_COMMENT.test(value), { error: CONTENT_MESSAGES.commentChars })

// What separates the links in the stored text, so none of it can be part of one.
const LINK_SEPARATORS = /[\s,;]+/

/** The address in its normal form, or null when the text is not one http(s) address. */
export function toSocialLink(text: string): string | null {
  if (LINK_SEPARATORS.test(text)) return null
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * The profile stores social links as free text. Only valid http(s) addresses are passed on, separated by
 * whitespace, commas or semicolons; anything else (javascript: links, plain words) is dropped.
 */
export function parseSocialLinks(text: string | null): string[] {
  const links = (text?.split(LINK_SEPARATORS) ?? []).map(toSocialLink).filter((link) => link !== null)
  return [...new Set(links)].slice(0, MAX_SOCIAL_LINKS)
}
