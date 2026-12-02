import { describe, expect, it } from 'vitest'
import { searchPath, withPage } from './paths.ts'
import { changeSearch, defaultSort, parseSearchParams, serializeSearchParams, toApiParams } from './searchParams.ts'
import type { SearchState } from './searchParams.ts'

const parse = (query: string) => parseSearchParams(new URLSearchParams(query))
const state = (patch: Partial<SearchState> = {}): SearchState => ({ q: '', genre: null, sort: 'newest', page: 1, ...patch })

describe('parseSearchParams', () => {
  it('gives the defaults for an empty address', () => {
    expect(parse('')).toEqual({ q: '', genre: null, sort: 'newest', page: 1 })
  })

  it('reads text, genre, sort and page', () => {
    expect(parse('q=titan&genre=3&sort=popular&page=4')).toEqual({ q: 'titan', genre: 3, sort: 'popular', page: 4 })
  })

  it('trims the text and cuts it at 100 characters', () => {
    expect(parse('q=%20%20titan%20%20').q).toBe('titan')
    expect(parse(`q=${'a'.repeat(150)}`).q).toHaveLength(100)
    expect(parse('q=%20%20%20').q).toBe('')
  })

  it('defaults the sort to relevance with text and to newest without', () => {
    expect(parse('q=titan').sort).toBe('relevance')
    expect(parse('genre=2').sort).toBe('newest')
    expect(defaultSort('')).toBe('newest')
    expect(defaultSort('x')).toBe('relevance')
  })

  it('never keeps relevance without text', () => {
    expect(parse('sort=relevance').sort).toBe('newest')
    expect(parse('q=%20&sort=relevance').sort).toBe('newest')
    expect(parse('q=titan&sort=relevance').sort).toBe('relevance')
  })

  it.each([
    ['genre=abc', null],
    ['genre=0', null],
    ['genre=-2', null],
    ['genre=1.5', null],
    ['genre=99999999999', null],
    ['genre=', null],
    ['genre=3&genre=4', 3],
  ])('reads %s as genre %s', (query, genre) => {
    expect(parse(query).genre).toBe(genre)
  })

  it.each(['page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=10001', 'page=', 'page=1e3'])('falls back to page 1 for %s', (query) => {
    expect(parse(query).page).toBe(1)
  })

  it('falls back to the default for an unknown sort', () => {
    expect(parse('sort=random').sort).toBe('newest')
    expect(parse('q=a&sort=random').sort).toBe('relevance')
  })
})

describe('serializeSearchParams', () => {
  const text = (value: SearchState) => serializeSearchParams(value).toString()

  it('leaves out everything that is a default', () => {
    expect(text(state())).toBe('')
    expect(text(state({ q: 'titan', sort: 'relevance' }))).toBe('q=titan')
    expect(text(state({ page: 1 }))).toBe('')
  })

  it('keeps what differs from the default', () => {
    expect(text(state({ q: 'titan', genre: 3, sort: 'popular', page: 2 }))).toBe('q=titan&genre=3&sort=popular&page=2')
    expect(text(state({ sort: 'popular' }))).toBe('sort=popular')
    expect(text(state({ q: 'titan', sort: 'newest' }))).toBe('q=titan&sort=newest')
  })

  it('drops sort=relevance when there is no text', () => {
    expect(text(state({ sort: 'relevance' }))).toBe('')
    expect(text(state({ q: '   ', sort: 'relevance' }))).toBe('')
    expect(text(state({ q: '   ', sort: 'relevance', genre: 2 }))).toBe('genre=2')
  })

  it('trims the text and encodes special characters', () => {
    expect(text(state({ q: '  a&b=c  ', sort: 'relevance' }))).toBe('q=a%26b%3Dc')
  })

  it('round-trips through parse', () => {
    for (const value of [
      state(),
      state({ q: 'супергерой', sort: 'relevance', genre: 2 }),
      state({ q: 'x', sort: 'popular', page: 5 }),
      state({ genre: 8, page: 3 }),
    ]) {
      expect(parse(text(value))).toEqual(value)
    }
  })
})

describe('changeSearch', () => {
  it('goes back to the first page for any change', () => {
    expect(changeSearch(state({ q: 'a', sort: 'relevance', page: 6 }), { genre: 2 }).page).toBe(1)
    expect(changeSearch(state({ page: 3 }), { sort: 'popular' }).page).toBe(1)
    expect(changeSearch(state({ page: 3 }), { q: 'new' }).page).toBe(1)
  })

  it('follows the default sort for a new text, unless the user chose a sort', () => {
    expect(changeSearch(state(), { q: 'titan' }).sort).toBe('relevance')
    expect(changeSearch(state({ q: 'titan', sort: 'relevance' }), { q: '' }).sort).toBe('newest')
    expect(changeSearch(state({ sort: 'popular' }), { q: 'titan' }).sort).toBe('popular')
    expect(changeSearch(state({ q: 'a', sort: 'popular' }), { q: '' }).sort).toBe('popular')
  })

  it('never produces relevance without text', () => {
    expect(changeSearch(state({ q: 'a', sort: 'relevance' }), { q: '   ' }).sort).toBe('newest')
    expect(changeSearch(state(), { sort: 'relevance' }).sort).toBe('newest')
  })

  it('keeps the genre unless it is changed, and can clear it', () => {
    expect(changeSearch(state({ genre: 4 }), { q: 'a' }).genre).toBe(4)
    expect(changeSearch(state({ genre: 4 }), { genre: null }).genre).toBeNull()
    expect(changeSearch(state({ genre: 4 }), { genre: 5 }).genre).toBe(5)
  })

  it('trims the new text', () => {
    expect(changeSearch(state(), { q: '  titan ' }).q).toBe('titan')
  })
})

describe('toApiParams', () => {
  it('leaves out the empty text and the empty genre', () => {
    expect(toApiParams(state({ page: 2 }))).toEqual({ q: undefined, genre: undefined, sort: 'newest', page: 2 })
    expect(toApiParams(state({ q: 'a', genre: 3, sort: 'relevance' }))).toEqual({ q: 'a', genre: 3, sort: 'relevance', page: 1 })
  })
})

describe('paths', () => {
  it('builds the search address from a state', () => {
    expect(searchPath(state())).toBe('/search')
    expect(searchPath(state({ q: 'titan', genre: 2, sort: 'relevance' }))).toBe('/search?q=titan&genre=2')
  })

  it('changes only the page of an address', () => {
    expect(withPage(new URLSearchParams('q=titan&page=2'), 3)).toBe('?q=titan&page=3')
    expect(withPage(new URLSearchParams('q=titan&page=2'), 1)).toBe('?q=titan')
    expect(withPage(new URLSearchParams(''), 1)).toBe('?')
    expect(withPage(new URLSearchParams('genre=2'), 2)).toBe('?genre=2&page=2')
  })
})
