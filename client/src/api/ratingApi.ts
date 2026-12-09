import type { RatingResponse } from '@mataink/shared'
import { request } from './http.ts'

export const putRating = (comicId: number, rating: number) =>
  request<RatingResponse>(`/api/comics/${comicId}/rating`, { method: 'PUT', body: { rating } })

export const deleteRating = (comicId: number) =>
  request<RatingResponse>(`/api/comics/${comicId}/rating`, { method: 'DELETE' })
