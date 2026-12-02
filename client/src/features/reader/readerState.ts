// What the reading mode shows. Components only draw this; the decisions are made here.
import type { EpisodeReadResponse, LockReason } from '@mataink/shared'

export type LockedEpisode = Extract<EpisodeReadResponse, { locked: true }>

export interface LockedPanelModel {
  heading: string
  message: string
  /** Which buttons the panel has. Purchase is not available yet, so «buy» is shown disabled. */
  actions: ('login' | 'register' | 'buy-disabled')[]
  /** A note under the buttons. */
  note: string | null
}

const PURCHASE_NOTE = 'Купівля епізодів стане доступною згодом.'

export function lockedPanelModel(episode: Pick<LockedEpisode, 'lockReason' | 'price'>): LockedPanelModel {
  const reasons: Record<LockReason, LockedPanelModel> = {
    login_required: {
      heading: 'Увійдіть, щоб читати',
      message: `Цей епізод платний${episode.price ? ` (${episode.price} C)` : ''}. Увійдіть або зареєструйтеся, щоб отримати доступ.`,
      actions: ['login', 'register'],
      note: null,
    },
    purchase_required: {
      heading: 'Платний епізод',
      message: `Вартість доступу: ${episode.price ?? 0} C.`,
      actions: ['buy-disabled'],
      note: PURCHASE_NOTE,
    },
    moderator_cannot_purchase: {
      heading: 'Платний епізод',
      message: 'Обліковий запис модератора не купує епізоди. Матеріали на перевірку відкриваються в режимі інспекції.',
      actions: [],
      note: null,
    },
  }
  return reasons[episode.lockReason]
}

export type ReaderContent =
  | { kind: 'pages'; pages: { pageNumber: number; url: string }[] }
  | { kind: 'locked'; panel: LockedPanelModel }

/** Pages for an episode that may be read, the lock panel for one that may not. */
export function readerContent(episode: EpisodeReadResponse): ReaderContent {
  return episode.locked
    ? { kind: 'locked', panel: lockedPanelModel(episode) }
    : { kind: 'pages', pages: episode.pages }
}

/** Only the first pages are loaded at once; the rest wait until the reader scrolls near them. */
export const EAGER_PAGES = 2

export const pageLoading = (index: number): 'eager' | 'lazy' => (index < EAGER_PAGES ? 'eager' : 'lazy')

/** A view is counted only for an episode that was really shown, and never for a moderator. */
export function shouldCountView(episode: EpisodeReadResponse, role: 'reader' | 'moderator' | null): boolean {
  return !episode.locked && role !== 'moderator'
}

/** «Розділ 01» above the title in the reader. */
export const chapterLabel = (number: number): string => `Розділ ${String(number).padStart(2, '0')}`
