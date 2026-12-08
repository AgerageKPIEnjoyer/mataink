// Author cabinet: statistics, the sales report and the public profile (ТЗ 4.1.2-12, 4.1.2-13, 4.1.4-09, 4.1.4-10).
import * as z from 'zod'
import {
  BIO_MAX_LENGTH,
  characterCount,
  MAX_SOCIAL_LINKS,
  normalizeText,
  SOCIAL_LINKS_MAX_LENGTH,
  toSocialLink,
} from './content.js'

export const CABINET_MESSAGES = {
  bioTooLong: 'Текст про автора занадто довгий (не більше 1000 символів)',
  bioChars: 'Текст про автора не може містити керівних символів',
  linkInvalid: 'Посилання має бути адресою на кшталт https://example.com, без пробілів, ком і крапок з комою',
  tooManyLinks: 'Можна додати не більше 5 посилань',
  linksTooLong: 'Посилання разом задовгі (не більше 500 символів)',
  dateInvalid: 'Вкажіть коректну дату',
  periodOrder: 'Дата «Від» не може бути пізнішою за дату «До»',
} as const

// --- Public profile ---------------------------------------------------------------------------------------------

// Every control character except the line break and the tab.
const FORBIDDEN_IN_BIO = /[^\P{Cc}\n\t]/u

/** «Про автора». Any language and symbols: the limits of titles and annotations are about the works themselves. */
export const bioSchema = z
  .string({ error: CABINET_MESSAGES.bioTooLong })
  .transform((value) => normalizeText(value).trim())
  .refine((value) => characterCount(value) <= BIO_MAX_LENGTH, { error: CABINET_MESSAGES.bioTooLong })
  .refine((value) => !FORBIDDEN_IN_BIO.test(value), { error: CABINET_MESSAGES.bioChars })

/** Up to 5 http(s) addresses. Empty entries are left out, and so is a repeated address. */
export const socialLinksSchema = z
  .array(z.string({ error: CABINET_MESSAGES.linkInvalid }), { error: CABINET_MESSAGES.linkInvalid })
  .transform((entries, context) => {
    const refuse = (message: string) => {
      context.addIssue({ code: 'custom', message })
      return z.NEVER
    }
    const filled = entries.map((entry) => entry.trim()).filter((entry) => entry !== '')
    if (filled.length > MAX_SOCIAL_LINKS) return refuse(CABINET_MESSAGES.tooManyLinks)
    const links = filled.map(toSocialLink).filter((link) => link !== null)
    if (links.length < filled.length) return refuse(CABINET_MESSAGES.linkInvalid)
    const unique = [...new Set(links)]
    return unique.join('\n').length > SOCIAL_LINKS_MAX_LENGTH ? refuse(CABINET_MESSAGES.linksTooLong) : unique
  })

/** Body of PATCH /api/author/profile. A missing field stays as it is. */
export const authorProfileSchema = z.object({ bio: bioSchema.optional(), socialLinks: socialLinksSchema.optional() })

export type AuthorProfileInput = z.input<typeof authorProfileSchema>
export type AuthorProfileChanges = z.output<typeof authorProfileSchema>

/** The author's own profile, as the form edits it. */
export interface OwnProfileDto {
  bio: string
  socialLinks: string[]
}

// --- Statistics -------------------------------------------------------------------------------------------------

export interface AuthorStatsResponse {
  /** Different users that keep at least one of the author's works in their library. */
  libraryUsers: number
  /** Views of all episodes of all works of the author. */
  totalViews: number
}

// --- Sales report -----------------------------------------------------------------------------------------------

/** The days of the report begin and end by this clock. */
export const REPORT_TIME_ZONE = 'Europe/Kyiv'
/** The period when none is given: the last 30 days, today included. */
export const REPORT_DEFAULT_DAYS = 30

const reportDate = z.iso
  .date({ error: CABINET_MESSAGES.dateInvalid })
  .refine((day) => day >= '2000-01-01' && day <= '2999-12-31', { error: CABINET_MESSAGES.dateInvalid })
  .optional()

/** Query of GET /api/author/finance: days as YYYY-MM-DD, both included. */
export const financeQuerySchema = z.object({ from: reportDate, to: reportDate })

export type FinanceQuery = z.output<typeof financeQuerySchema>

export interface SalesRowDto {
  comicId: number
  comicTitle: string
  episodeId: number
  episodeNumber: number
  episodeTitle: string
  /** Number of purchases. */
  sales: number
  /** What the readers paid for them. */
  coins: number
}

export interface AuthorFinanceResponse {
  /** All coins ever earned: an accounting number, payouts are not implemented. */
  balance: number
  /** The period of the report, YYYY-MM-DD. */
  from: string
  to: string
  rows: SalesRowDto[]
  totalSales: number
  totalCoins: number
}
