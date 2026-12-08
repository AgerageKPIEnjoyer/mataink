import { describe, expect, it } from 'vitest'
import { libraryButtonKind, libraryTab, pageToFallBackTo } from './library.ts'

describe('the library button', () => {
  it('adds or removes for a reader, according to the state', () => {
    expect(libraryButtonKind('not_added', 'reader')).toBe('add')
    expect(libraryButtonKind('added', 'reader')).toBe('remove')
  })

  it('leads a guest to the login', () => {
    expect(libraryButtonKind('not_added', null)).toBe('login')
  })

  it('is not shown to a moderator, nor for a comic that cannot be added', () => {
    expect(libraryButtonKind('not_added', 'moderator')).toBe('hidden')
    expect(libraryButtonKind('unavailable', 'reader')).toBe('hidden')
  })
})

describe('the tab of the address', () => {
  it('is the purchases only when it says so', () => {
    expect(libraryTab(new URLSearchParams('tab=purchases&page=2'))).toBe('purchases')
    expect(libraryTab(new URLSearchParams(''))).toBe('saved')
    expect(libraryTab(new URLSearchParams('tab=history'))).toBe('saved')
  })
})

describe('a library page without entries', () => {
  const page = (number: number, items: number, total: number) => ({
    page: number,
    pageSize: 10,
    total,
    totalPages: Math.ceil(total / 10),
    items: Array.from({ length: items }),
  })

  it('goes back when the last entry of a later page is gone', () => {
    expect(pageToFallBackTo(page(2, 0, 10))).toBe(1)
  })

  it('goes to the last page from far past the end', () => {
    expect(pageToFallBackTo(page(9, 0, 25))).toBe(3)
  })

  it('stays when it has entries, when it is the first page and when the library is empty', () => {
    expect(pageToFallBackTo(page(2, 1, 11))).toBeNull()
    expect(pageToFallBackTo(page(1, 0, 0))).toBeNull()
    expect(pageToFallBackTo(page(3, 0, 0))).toBeNull()
  })
})
