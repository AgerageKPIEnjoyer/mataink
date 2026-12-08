import type { ModerationEpisodeDetail, ModerationQueueResponse, VerdictInput, VerdictResponse } from '@mataink/shared'
import { request } from './http.ts'

export const getModerationQueue = (page: number) =>
  request<ModerationQueueResponse>(`/api/moderation/queue?page=${page}`)

export const getModerationEpisode = (episodeId: number) =>
  request<ModerationEpisodeDetail>(`/api/moderation/episodes/${episodeId}`)

export const postVerdict = (episodeId: number, verdict: VerdictInput) =>
  request<VerdictResponse>(`/api/moderation/episodes/${episodeId}/verdict`, { method: 'POST', body: verdict })
