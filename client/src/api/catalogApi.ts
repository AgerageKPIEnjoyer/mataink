import type {
  ComicDetail,
  ComicListResponse,
  ComicSort,
  EpisodeListResponse,
  GenreDto,
} from '@mataink/shared'
import { request } from './http.ts'

export interface ComicListParams {
  q?: string
  genre?: number
  sort?: ComicSort
  page?: number
}

/** Public pages: they also work for guests, and for a user whose session has just ended. */
const PUBLIC = { publicPage: true } as const

function toQuery(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      query.set(name, String(value))
    }
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

export const getGenres = () => request<GenreDto[]>('/api/genres', PUBLIC)

export const getComics = (params: ComicListParams) =>
  request<ComicListResponse>(`/api/comics${toQuery({ ...params })}`, PUBLIC)

export const getComic = (comicId: number | string) => request<ComicDetail>(`/api/comics/${comicId}`, PUBLIC)

export const getEpisodes = (comicId: number | string, page: number) =>
  request<EpisodeListResponse>(`/api/comics/${comicId}/episodes${toQuery({ page })}`, PUBLIC)
