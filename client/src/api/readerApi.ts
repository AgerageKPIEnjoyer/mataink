import type { EpisodeReadResponse, ViewResponse } from '@mataink/shared'
import { request } from './http.ts'

export const getEpisode = (comicId: number | string, number: number | string) =>
  request<EpisodeReadResponse>(`/api/comics/${comicId}/episodes/${number}`, { publicPage: true })

export const recordView = (comicId: number | string, number: number | string) =>
  request<ViewResponse>(`/api/comics/${comicId}/episodes/${number}/view`, { method: 'POST', publicPage: true })
