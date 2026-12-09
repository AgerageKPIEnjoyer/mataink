import { describe, expect, it } from 'vitest'
import type { EpisodeReadResponse } from '@mataink/shared'
import {
  chapterLabel,
  EAGER_PAGES,
  lockedPanelModel,
  pageLoading,
  readerContent,
  shouldAutoOpenPurchase,
  shouldCountView,
} from './readerState.ts'

const meta = {
  comicId: 1,
  comicTitle: 'Ascend of Titanblade',
  number: 2,
  title: 'Тіні над містом',
  access: 'paid' as const,
  price: 10,
  prevNumber: 1,
  nextNumber: 3,
  likesCount: 4,
  liked: false,
  likeAccess: 'open' as const,
}

const open: EpisodeReadResponse = { ...meta, locked: false, pages: [{ pageNumber: 1, url: 'https://s3/p1' }] }
const locked = (lockReason: 'login_required' | 'purchase_required' | 'moderator_cannot_purchase'): EpisodeReadResponse => ({
  ...meta,
  locked: true,
  lockReason,
  pageCount: 6,
  previewUrl: null,
})

describe('readerContent: the locked rendering decision', () => {
  it('shows pages for an episode that may be read', () => {
    expect(readerContent(open)).toEqual({ kind: 'pages', pages: [{ pageNumber: 1, url: 'https://s3/p1' }] })
  })

  it('shows a panel, never pages, for a locked episode', () => {
    for (const reason of ['login_required', 'purchase_required', 'moderator_cannot_purchase'] as const) {
      const content = readerContent(locked(reason))
      expect(content.kind).toBe('locked')
      expect(content).not.toHaveProperty('pages')
    }
  })
})

describe('lockedPanelModel', () => {
  it('invites a guest to log in or register', () => {
    const model = lockedPanelModel({ lockReason: 'login_required', price: 10 })

    expect(model.heading).toBe('Увійдіть, щоб читати')
    expect(model.actions).toEqual(['login', 'register'])
    expect(model.message).toContain('10 C')
  })

  it('shows the price and a buy button to a reader', () => {
    const model = lockedPanelModel({ lockReason: 'purchase_required', price: 25 })

    expect(model.message).toContain('25 C')
    expect(model.actions).toEqual(['buy'])
  })

  it('offers a moderator nothing to buy', () => {
    const model = lockedPanelModel({ lockReason: 'moderator_cannot_purchase', price: 10 })

    expect(model.actions).toEqual([])
    expect(model.message).toContain('модератора')
  })

  it('copes with a missing price', () => {
    expect(lockedPanelModel({ lockReason: 'login_required', price: null }).message).not.toContain('null')
    expect(lockedPanelModel({ lockReason: 'purchase_required', price: null }).message).toContain('0 C')
  })
})

describe('shouldAutoOpenPurchase', () => {
  it('opens the purchase window only for a reader who can buy', () => {
    expect(shouldAutoOpenPurchase({ lockReason: 'purchase_required', price: 10 })).toBe(true)
    expect(shouldAutoOpenPurchase({ lockReason: 'login_required', price: 10 })).toBe(false)
    expect(shouldAutoOpenPurchase({ lockReason: 'moderator_cannot_purchase', price: 10 })).toBe(false)
    expect(shouldAutoOpenPurchase({ lockReason: 'purchase_required', price: null })).toBe(false)
  })
})

describe('pageLoading', () => {
  it('loads the first pages at once and the rest lazily', () => {
    expect(Array.from({ length: 5 }, (_, index) => pageLoading(index))).toEqual(['eager', 'eager', 'lazy', 'lazy', 'lazy'])
    expect(EAGER_PAGES).toBe(2)
  })
})

describe('shouldCountView', () => {
  it('counts an episode that was shown, for guests and readers', () => {
    expect(shouldCountView(open, null)).toBe(true)
    expect(shouldCountView(open, 'reader')).toBe(true)
  })

  it('does not count a locked episode or a moderator', () => {
    expect(shouldCountView(locked('login_required'), null)).toBe(false)
    expect(shouldCountView(locked('purchase_required'), 'reader')).toBe(false)
    expect(shouldCountView(open, 'moderator')).toBe(false)
  })
})

describe('chapterLabel', () => {
  it('pads the number to two digits', () => {
    expect(chapterLabel(1)).toBe('Розділ 01')
    expect(chapterLabel(24)).toBe('Розділ 24')
    expect(chapterLabel(120)).toBe('Розділ 120')
  })
})
