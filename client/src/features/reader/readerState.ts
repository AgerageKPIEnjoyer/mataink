// What the reading mode shows. Components only draw this; the decisions are made here.
import type { EpisodeReadResponse, LockReason } from '@mataink/shared'

export type LockedEpisode = Extract<EpisodeReadResponse, { locked: true }>

export interface LockedPanelModel {
  heading: string
  message: string
  /** Which buttons the panel has. */
  actions: ('login' | 'register' | 'buy')[]
}

export function lockedPanelModel(episode: Pick<LockedEpisode, 'lockReason' | 'price'>): LockedPanelModel {
  const reasons: Record<LockReason, LockedPanelModel> = {
    login_required: {
      heading: 'Увійдіть, щоб читати',
      message: `Цей епізод платний${episode.price ? ` (${episode.price} C)` : ''}. Увійдіть або зареєструйтеся, щоб отримати доступ.`,
      actions: ['login', 'register'],
    },
    purchase_required: {
      heading: 'Платний епізод',
      message: `Вартість доступу: ${episode.price ?? 0} C.`,
      actions: ['buy'],
    },
    moderator_cannot_purchase: {
      heading: 'Платний епізод',
      message: 'Обліковий запис модератора не купує епізоди. Матеріали на перевірку відкриваються в режимі інспекції.',
      actions: [],
    },
  }
  return reasons[episode.lockReason]
}

/** The purchase window opens by itself for a reader who can buy the episode (ТЗ 4.1.1-06). */
export const shouldAutoOpenPurchase = (episode: Pick<LockedEpisode, 'lockReason' | 'price'>): boolean =>
  episode.lockReason === 'purchase_required' && episode.price !== null

export type ReaderContent =
  | { kind: 'pages'; pages: { pageNumber: number; url: string }[] }
  | { kind: 'locked'; episode: LockedEpisode; panel: LockedPanelModel }

/** Pages for an episode that may be read, the lock panel for one that may not. */
export function readerContent(episode: EpisodeReadResponse): ReaderContent {
  return episode.locked
    ? { kind: 'locked', episode, panel: lockedPanelModel(episode) }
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
