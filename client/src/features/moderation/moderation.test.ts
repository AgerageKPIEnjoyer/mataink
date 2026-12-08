import { describe, expect, it } from 'vitest'
import {
  checkVerdict,
  episodeSummary,
  inspectionPath,
  numericDate,
  pagesCount,
  pageToShow,
  parseQueuePage,
  queuePagePath,
  verdictDone,
  worksCount,
} from './moderation.ts'

describe('the queue address', () => {
  it('reads the page and falls back to the first one', () => {
    expect(parseQueuePage('3')).toBe(3)
    for (const value of [null, '', '0', '-1', '1.5', 'x', '123456']) {
      expect(parseQueuePage(value)).toBe(1)
    }
  })

  it('leaves the first page out of the address', () => {
    expect(queuePagePath(1)).toBe('/moderation')
    expect(queuePagePath(2)).toBe('/moderation?page=2')
    expect(inspectionPath(7)).toBe('/moderation/episodes/7')
  })

  it('shows the last page when the remembered one is gone', () => {
    expect(pageToShow(3, 2)).toBe(2)
    expect(pageToShow(2, 2)).toBe(2)
    expect(pageToShow(5, 0)).toBe(1)
  })
})

describe('labels', () => {
  it('counts in Ukrainian', () => {
    expect([1, 3, 15].map(worksCount)).toEqual(['1 робота', '3 роботи', '15 робіт'])
    expect([21, 22, 11].map(pagesCount)).toEqual(['21 сторінка', '22 сторінки', '11 сторінок'])
  })

  it('writes dates and the episode line like the screens', () => {
    expect(numericDate('2026-04-22T21:30:00Z', 'UTC')).toBe('22.04.2026')
    expect(episodeSummary({ number: 25, access: 'paid', price: 10 })).toBe('25 · Платний · 10 C')
    expect(episodeSummary({ number: 1, access: 'free', price: null })).toBe('1 · Безкоштовний')
  })

  it('says what happened after a verdict', () => {
    expect(verdictDone('published', 'T', 2)).toBe('«T», епізод 2: схвалено й опубліковано')
    expect(verdictDone('approved', 'T', 2)).toContain('в призначену дату')
    expect(verdictDone('returned', 'T', 2)).toContain('повернено')
    expect(verdictDone('rejected', 'T', 2)).toContain('відхилено')
  })
})

describe('checkVerdict', () => {
  it('wants a choice', () => {
    const result = checkVerdict(null, '')
    expect(result.ok === false && result.errors.verdict).toMatch(/Оберіть вердикт/)
  })

  it('wants a comment to return or reject', () => {
    for (const verdict of ['return', 'reject'] as const) {
      const result = checkVerdict(verdict, '  \n ')
      expect(result.ok === false && result.errors.comment).toMatch(/обов’язковий/)
    }
  })

  it('lets an approval go without one, and does not send an empty comment', () => {
    expect(checkVerdict('approve', '   ')).toEqual({ ok: true, input: { verdict: 'approve' } })
  })

  it('trims the comment and limits its length', () => {
    expect(checkVerdict('return', '  Виправте  ')).toEqual({ ok: true, input: { verdict: 'return', comment: 'Виправте' } })
    const long = checkVerdict('reject', 'x'.repeat(2001))
    expect(long.ok === false && long.errors.comment).toMatch(/занадто довгий/)
  })
})
