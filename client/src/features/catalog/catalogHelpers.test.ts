import { describe, expect, it } from 'vitest'
import { episodeBadge } from './episodes.ts'
import { formatDate, formatRating, formatViews, pluralize } from './format.ts'
import { pageWindow } from './pagination.ts'

describe('episodeBadge', () => {
  it('says free for a free episode, even if it somehow is marked purchased', () => {
    expect(episodeBadge({ access: 'free', price: null, purchased: false })).toEqual({ kind: 'free', label: 'Безкоштовно' })
    expect(episodeBadge({ access: 'free', price: null, purchased: true }).kind).toBe('free')
  })

  it('shows the price of a paid episode in coins', () => {
    expect(episodeBadge({ access: 'paid', price: 10, purchased: false })).toEqual({ kind: 'paid', label: '10 C' })
    expect(episodeBadge({ access: 'paid', price: 100, purchased: false }).label).toBe('100 C')
  })

  it('says purchased for a paid episode the user bought', () => {
    expect(episodeBadge({ access: 'paid', price: 10, purchased: true })).toEqual({ kind: 'purchased', label: 'Придбано' })
  })
})

describe('formatViews', () => {
  it.each([
    [0, '0'],
    [999, '999'],
    [1000, '1,0 тис.'],
    [1500, '1,5 тис.'],
    [999_000, '999,0 тис.'],
    [1_000_000, '1,0 млн'],
    [1_250_000, '1,3 млн'],
  ])('%i → %s', (count, text) => {
    expect(formatViews(count)).toBe(text)
  })
})

describe('formatDate', () => {
  it('writes the day, the short month and the year', () => {
    expect(formatDate('2025-11-17T10:00:00Z', 'UTC')).toBe('17 лист. 2025')
    expect(formatDate('2026-01-05T10:00:00Z', 'UTC')).toBe('05 січ. 2026')
  })

  it('uses the time zone it is given', () => {
    expect(formatDate('2025-12-31T23:30:00Z', 'UTC')).toBe('31 груд. 2025')
    expect(formatDate('2025-12-31T23:30:00Z', 'Europe/Kyiv')).toBe('01 січ. 2026')
  })
})

describe('formatRating', () => {
  it('has one decimal digit', () => {
    expect(formatRating(4.6)).toBe('4.6')
    expect(formatRating(5)).toBe('5.0')
  })
})

describe('pluralize', () => {
  const word = (count: number) => pluralize(count, 'епізод', 'епізоди', 'епізодів')

  it.each([
    [0, 'епізодів'],
    [1, 'епізод'],
    [2, 'епізоди'],
    [4, 'епізоди'],
    [5, 'епізодів'],
    [11, 'епізодів'],
    [12, 'епізодів'],
    [14, 'епізодів'],
    [21, 'епізод'],
    [22, 'епізоди'],
    [24, 'епізоди'],
    [25, 'епізодів'],
    [101, 'епізод'],
    [111, 'епізодів'],
  ])('%i → %s', (count, expected) => {
    expect(word(count)).toBe(expected)
  })
})

describe('pageWindow', () => {
  it('lists every page when there are few', () => {
    expect(pageWindow(1, 1)).toEqual([1])
    expect(pageWindow(2, 3)).toEqual([1, 2, 3])
    expect(pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('keeps the first, the last and the neighbours of the current page', () => {
    expect(pageWindow(1, 20)).toEqual([1, 2, 'gap', 20])
    expect(pageWindow(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20])
    expect(pageWindow(20, 20)).toEqual([1, 'gap', 19, 20])
  })

  it('does not put a gap where only one page is missing', () => {
    expect(pageWindow(4, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10])
    expect(pageWindow(7, 10)).toEqual([1, 'gap', 6, 7, 8, 9, 10])
  })
})
