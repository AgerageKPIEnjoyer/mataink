// What the moderator's pages say and check, apart from React.
import { pluralize, verdictSchema } from '@mataink/shared'
import type { EpisodeStatus, ModerationEpisodeDetail, ModerationVerdict, VerdictInput } from '@mataink/shared'

export const MODERATION_HOME = '/moderation'
export const queuePagePath = (page: number): string => (page > 1 ? `${MODERATION_HOME}?page=${page}` : MODERATION_HOME)
export const inspectionPath = (episodeId: number): string => `${MODERATION_HOME}/episodes/${episodeId}`

/** The page named in the address; anything unreadable is the first one. */
export function parseQueuePage(value: string | null): number {
  return value !== null && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 1
}

/** Verdicts empty the queue, so a remembered page may be past the end: then the last page is the one to show. */
export function pageToShow(requested: number, totalPages: number): number {
  return Math.min(requested, Math.max(1, totalPages))
}

export const worksCount = (total: number): string => `${total} ${pluralize(total, 'робота', 'роботи', 'робіт')}`
export const pagesCount = (total: number): string => `${total} ${pluralize(total, 'сторінка', 'сторінки', 'сторінок')}`

/** «22.04.2026», as on screen 4.11. The time zone can be fixed (tests); by default it is the moderator's own. */
export const numericDate = (iso: string, timeZone?: string): string =>
  new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).format(new Date(iso))

export const dateAndTime = (iso: string, timeZone?: string): string =>
  new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso))

/** «25 · Платний · 10 C» of screen 4.18. */
export const episodeSummary = ({ number, access, price }: Pick<ModerationEpisodeDetail, 'number' | 'access' | 'price'>) =>
  access === 'paid' ? `${number} · Платний · ${price} C` : `${number} · Безкоштовний`

/**
 * The list the moderator ticks off while looking (screen 4.18, ТЗ 4.1.3-16, 4.1.3-17, 4.1.4-11). It is a memory aid
 * on this page only: nothing of it is sent or stored.
 */
export const CHECKLIST = [
  'Відповідає правилам платформи',
  'Відповідає законодавству',
  'Відсутній плагіат (ручна перевірка)',
  'Метадані коректні',
  'Ціна в межах дозволеного',
] as const

/** In the order of screen 4.18. */
export const VERDICT_OPTIONS: readonly ModerationVerdict[] = ['approve', 'return', 'reject']

export interface VerdictErrors {
  verdict?: string
  comment?: string
}

/** The same schema as on the server decides; an empty comment is not sent at all. */
export function checkVerdict(
  verdict: ModerationVerdict | null,
  comment: string,
): { ok: true; input: VerdictInput } | { ok: false; errors: VerdictErrors } {
  const input = { verdict: verdict ?? undefined, ...(comment.trim() ? { comment } : {}) }
  const result = verdictSchema.safeParse(input)
  if (result.success) return { ok: true, input: result.data }
  const errors: VerdictErrors = {}
  for (const issue of result.error.issues) {
    const field = issue.path[0] === 'comment' ? 'comment' : 'verdict'
    errors[field] ??= issue.message
  }
  return { ok: false, errors }
}

/** What the confirmation window says before a verdict, which cannot be taken back. */
export function verdictConsequence(verdict: ModerationVerdict): string {
  switch (verdict) {
    case 'approve':
      return 'Епізод стане доступним читачам (за наявності дати публікації — не раніше неї). Якщо це перший епізод, проєкт з’явиться в каталозі.'
    case 'return':
      return 'Автор отримає ваш коментар, виправить зауваження й зможе подати епізод повторно.'
    case 'reject':
      return 'Відхилений епізод не можна подати повторно. Автор отримає ваш коментар.'
  }
}

/** The message shown in the queue after a verdict. */
export function verdictDone(status: EpisodeStatus, comicTitle: string, number: number): string {
  const episode = `«${comicTitle}», епізод ${number}`
  switch (status) {
    case 'published':
      return `${episode}: схвалено й опубліковано`
    case 'approved':
      return `${episode}: схвалено, буде опубліковано в призначену дату`
    case 'returned':
      return `${episode}: повернено автору на доопрацювання`
    case 'rejected':
      return `${episode}: відхилено`
    default:
      return `${episode}: вердикт винесено`
  }
}
