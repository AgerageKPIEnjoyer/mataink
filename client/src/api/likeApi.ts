import type { LikeResponse } from '@mataink/shared'
import { request } from './http.ts'

const path = (comicId: number | string, number: number | string) => `/api/comics/${comicId}/episodes/${number}/like`

export const putLike = (comicId: number | string, number: number | string) =>
  request<LikeResponse>(path(comicId, number), { method: 'PUT' })

export const deleteLike = (comicId: number | string, number: number | string) =>
  request<LikeResponse>(path(comicId, number), { method: 'DELETE' })
