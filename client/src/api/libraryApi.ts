import type { ComicListResponse, LibraryStateResponse, PurchaseListResponse } from '@mataink/shared'
import { request } from './http.ts'

export const getLibrary = (page: number) => request<ComicListResponse>(`/api/library?page=${page}`)

export const getPurchases = (page: number) => request<PurchaseListResponse>(`/api/library/purchases?page=${page}`)

export const addToLibrary = (comicId: number) =>
  request<LibraryStateResponse>(`/api/library/${comicId}`, { method: 'PUT' })

export const removeFromLibrary = (comicId: number) =>
  request<LibraryStateResponse>(`/api/library/${comicId}`, { method: 'DELETE' })
