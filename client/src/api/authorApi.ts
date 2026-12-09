import type {
  ActivateAuthorResponse,
  AuthorComicDetail,
  AuthorComicsResponse,
  AuthorEpisodeDetail,
  AuthorFinanceResponse,
  AuthorProfileInput,
  AuthorStatsResponse,
  ComicFields,
  DeleteResponse,
  EpisodeCreatedResponse,
  EpisodeFieldsInput,
  EpisodePatchInput,
  OwnProfileDto,
  PageUploadResponse,
  PagesResponse,
  RestoreResponse,
  SubmitResponse,
} from '@mataink/shared'
import { request } from './http.ts'
import { uploadForm } from './upload.ts'
import type { UploadOptions } from './upload.ts'

type Progress = Pick<UploadOptions, 'onProgress' | 'signal'>

export const activateAuthor = () => request<ActivateAuthorResponse>('/api/author/activate', { method: 'POST' })

export const getAuthorStats = () => request<AuthorStatsResponse>('/api/author/stats')

/** Days as YYYY-MM-DD; the server fills in the ones that are left out. */
export function getAuthorFinance({ from, to }: { from?: string; to?: string }) {
  const query = new URLSearchParams()
  if (from) query.set('from', from)
  if (to) query.set('to', to)
  return request<AuthorFinanceResponse>(`/api/author/finance${query.size > 0 ? `?${query}` : ''}`)
}

export const getAuthorProfile = () => request<OwnProfileDto>('/api/author/profile')
export const updateAuthorProfile = (changes: AuthorProfileInput) =>
  request<OwnProfileDto>('/api/author/profile', { method: 'PATCH', body: changes })

export const getAuthorComics = () => request<AuthorComicsResponse>('/api/author/comics')
export const getAuthorComic = (comicId: number) => request<AuthorComicDetail>(`/api/author/comics/${comicId}`)
export const deleteComic = (comicId: number) =>
  request<DeleteResponse>(`/api/author/comics/${comicId}`, { method: 'DELETE' })

function comicForm(fields: ComicFields, cover: File | null): FormData {
  const form = new FormData()
  form.append('data', JSON.stringify(fields))
  if (cover) form.append('cover', cover)
  return form
}

export const createComic = (fields: ComicFields, cover: File, progress: Progress = {}) =>
  uploadForm<{ id: number }>('/api/author/comics', { method: 'POST', body: comicForm(fields, cover), ...progress })

/** Without a cover the old one stays. */
export const updateComic = (comicId: number, fields: ComicFields, cover: File | null, progress: Progress = {}) =>
  uploadForm<undefined>(`/api/author/comics/${comicId}`, { method: 'PATCH', body: comicForm(fields, cover), ...progress })

export const createEpisode = (comicId: number, fields: EpisodeFieldsInput) =>
  request<EpisodeCreatedResponse>(`/api/author/comics/${comicId}/episodes`, { method: 'POST', body: fields })
export const getAuthorEpisode = (episodeId: number) => request<AuthorEpisodeDetail>(`/api/author/episodes/${episodeId}`)
export const patchEpisode = (episodeId: number, patch: EpisodePatchInput) =>
  request<undefined>(`/api/author/episodes/${episodeId}`, { method: 'PATCH', body: patch })
export const deleteEpisode = (episodeId: number) =>
  request<DeleteResponse>(`/api/author/episodes/${episodeId}`, { method: 'DELETE' })
export const restoreEpisode = (episodeId: number) =>
  request<RestoreResponse>(`/api/author/episodes/${episodeId}/restore`, { method: 'POST' })
export const submitEpisode =(episodeId: number) =>
  request<SubmitResponse>(`/api/author/episodes/${episodeId}/submit`, { method: 'POST' })

function singleFile(name: string, file: File): FormData {
  const form = new FormData()
  form.append(name, file)
  return form
}

export const setPreview = (episodeId: number, file: File, progress: Progress = {}) =>
  uploadForm<undefined>(`/api/author/episodes/${episodeId}/preview`, {
    method: 'PUT',
    body: singleFile('preview', file),
    ...progress,
  })

export const uploadPage = (episodeId: number, file: File, progress: Progress = {}) =>
  uploadForm<PageUploadResponse>(`/api/author/episodes/${episodeId}/pages`, {
    method: 'POST',
    body: singleFile('image', file),
    ...progress,
  })

/** Replaces ALL pages of the episode by the pages of the archive. */
export const uploadArchive = (episodeId: number, file: File, progress: Progress = {}) =>
  uploadForm<PagesResponse>(`/api/author/episodes/${episodeId}/archive`, {
    method: 'POST',
    body: singleFile('archive', file),
    ...progress,
  })

export const deletePage = (episodeId: number, pageId: number) =>
  request<undefined>(`/api/author/episodes/${episodeId}/pages/${pageId}`, { method: 'DELETE' })
export const deleteAllPages = (episodeId: number) =>
  request<undefined>(`/api/author/episodes/${episodeId}/pages`, { method: 'DELETE' })
