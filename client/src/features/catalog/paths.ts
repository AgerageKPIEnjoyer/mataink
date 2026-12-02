import { serializeSearchParams } from './searchParams.ts'
import type { SearchState } from './searchParams.ts'

export const comicPath = (comicId: number | string): string => `/comics/${comicId}`

export const episodePath = (comicId: number | string, number: number | string): string =>
  `/comics/${comicId}/episodes/${number}`

/** The address of the search page for a state. */
export function searchPath(state: SearchState): string {
  const query = serializeSearchParams(state).toString()
  return query ? `/search?${query}` : '/search'
}

/** The same page with another page number, keeping the rest of the query. */
export function withPage(search: URLSearchParams, page: number): string {
  const params = new URLSearchParams(search)
  if (page > 1) {
    params.set('page', String(page))
  } else {
    params.delete('page')
  }
  const query = params.toString()
  return query ? `?${query}` : '?'
}
