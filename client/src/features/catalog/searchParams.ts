// What the address of the search page says: text, genre, sort and page. Anything invalid falls back to a default,
// so a hand-edited or old link still opens a working page.
import { COMIC_SORTS, MAX_PAGE, SEARCH_QUERY_MAX_LENGTH } from '@mataink/shared'
import type { ComicSort } from '@mataink/shared'

export interface SearchState {
  /** Trimmed; empty when there is no text. */
  q: string
  genre: number | null
  sort: ComicSort
  page: number
}

/** Without text the list is newest first; with text, the best match first. */
export const defaultSort = (q: string): ComicSort => (q === '' ? 'newest' : 'relevance')

const positiveInteger = (value: string | null, max: number): number | null => {
  if (value === null || !/^\d{1,10}$/.test(value)) {
    return null
  }
  const number = Number(value)
  return number >= 1 && number <= max ? number : null
}

export function parseSearchParams(params: URLSearchParams): SearchState {
  const q = (params.get('q') ?? '').trim().slice(0, SEARCH_QUERY_MAX_LENGTH).trim()
  const requested = COMIC_SORTS.find((sort) => sort === params.get('sort'))
  // The server refuses relevance without text, so it is never kept.
  const sort = requested === undefined || (requested === 'relevance' && q === '') ? defaultSort(q) : requested
  return {
    q,
    genre: positiveInteger(params.get('genre'), 2_147_483_647),
    sort,
    page: positiveInteger(params.get('page'), MAX_PAGE) ?? 1,
  }
}

/** The shortest address for a state: defaults are left out, and relevance is dropped when there is no text. */
export function serializeSearchParams(state: SearchState): URLSearchParams {
  const params = new URLSearchParams()
  const q = state.q.trim()
  if (q !== '') params.set('q', q)
  if (state.genre !== null) params.set('genre', String(state.genre))
  if (state.sort !== defaultSort(q) && !(state.sort === 'relevance' && q === '')) params.set('sort', state.sort)
  if (state.page > 1) params.set('page', String(state.page))
  return params
}

/** A new state after the user changed text, genre or sort. The page goes back to the first one. */
export function changeSearch(state: SearchState, change: Partial<Pick<SearchState, 'q' | 'genre' | 'sort'>>): SearchState {
  const q = (change.q ?? state.q).trim()
  // Unless the user picked a sort, the sort follows the default for the new text. Relevance needs text.
  const userChoseSort = state.sort !== defaultSort(state.q)
  const sort = change.sort ?? (userChoseSort ? state.sort : defaultSort(q))
  return { q, genre: change.genre === undefined ? state.genre : change.genre, sort: sort === 'relevance' && q === '' ? 'newest' : sort, page: 1 }
}

/** The parameters of the API request for a state. */
export function toApiParams(state: SearchState) {
  return {
    q: state.q === '' ? undefined : state.q,
    genre: state.genre ?? undefined,
    sort: state.sort,
    page: state.page,
  }
}
