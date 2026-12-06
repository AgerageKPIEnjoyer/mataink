// Request helpers for the author endpoints, shared by the author test files.
import type { Express } from 'express'
import request from 'supertest'
import { GENRE } from './fixtures.js'
import { png } from './images.js'

export const validComic = (overrides: Record<string, unknown> = {}) => ({
  title: 'Ascend of Titanblade',
  synopsis: 'A young smith finds a blade that remembers.',
  genreIds: [GENRE.fantasy, GENRE.action],
  credits: [{ name: 'Rebecca Wilson', role: 'Сценарист' }],
  ...overrides,
})

export interface ComicRequest {
  authorization: string
  data?: unknown
  /** null sends no cover at all. */
  cover?: Buffer | null
  /** Sends the "data" field as given (a string is not JSON-encoded again). */
  rawData?: string
  extraField?: [string, string]
}

function attachComic(req: request.Test, options: ComicRequest): request.Test {
  req.field('data', options.rawData ?? JSON.stringify(options.data ?? validComic()))
  if (options.extraField) {
    req.field(options.extraField[0], options.extraField[1])
  }
  if (options.cover !== null) {
    req.attach('cover', options.cover ?? png(600, 900), { filename: 'cover.png', contentType: 'image/png' })
  }
  return req
}

export function postComic(app: Express, options: ComicRequest) {
  return attachComic(request(app).post('/api/author/comics').set('Authorization', options.authorization), options)
}

export function patchComic(app: Express, comicId: number | string, options: ComicRequest) {
  return attachComic(request(app).patch(`/api/author/comics/${comicId}`).set('Authorization', options.authorization), options)
}

export const auth = (app: Express, authorization: string) => ({
  get: (path: string) => request(app).get(path).set('Authorization', authorization),
  post: (path: string) => request(app).post(path).set('Authorization', authorization),
  patch: (path: string) => request(app).patch(path).set('Authorization', authorization),
  put: (path: string) => request(app).put(path).set('Authorization', authorization),
  delete: (path: string) => request(app).delete(path).set('Authorization', authorization),
})

export type AuthedApi = ReturnType<typeof auth>

export const futureIso = (hours = 48): string => new Date(Date.now() + hours * 3_600_000).toISOString()
