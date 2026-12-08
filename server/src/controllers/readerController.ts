import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { libraryQuerySchema } from '@mataink/shared'
import { unauthorizedError } from '../errors.js'
import { requireRole } from '../middleware/auth.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { ReaderService } from '../services/readerService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface ReaderControllerDependencies {
  reader: ReaderService
  optionalAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

/** Reading mode endpoints; mounted under /api. */
export function createReaderController({ reader, optionalAuth, rateLimiters }: ReaderControllerDependencies): Router {
  const router = Router()

  // Page links are signed for the viewer, so they must not be stored by shared caches.
  router.get('/comics/:comicId/episodes/:number', rateLimiters.read, optionalAuth, async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.json(await reader.getEpisode(parseId(req.params.comicId), parseId(req.params.number), req.auth))
  })

  router.post('/comics/:comicId/episodes/:number/view', rateLimiters.view, optionalAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await reader.recordView(parseId(req.params.comicId), parseId(req.params.number), req.auth))
  })

  return router
}

export interface LibraryControllerDependencies {
  reader: ReaderService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

function userIdOf(req: Request): number {
  if (!req.auth) {
    throw unauthorizedError()
  }
  return req.auth.userId
}

/** Mounted under /api/library. For readers, authors included; a moderator is not a reader (ТЗ 4.1.2-23). */
export function createLibraryController({ reader, requireAuth, rateLimiters }: LibraryControllerDependencies): Router {
  const router = Router()

  // Personal data.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireAuth, requireRole('reader'))

  router.get('/', rateLimiters.read, async (req, res) => {
    const { page } = parseInput(libraryQuerySchema, req.query)
    res.json(await reader.listLibrary(userIdOf(req), page))
  })

  router.get('/purchases', rateLimiters.read, async (req, res) => {
    const { page } = parseInput(libraryQuerySchema, req.query)
    res.json(await reader.listPurchases(userIdOf(req), page))
  })

  router.put('/:comicId', rateLimiters.write, async (req, res) => {
    res.json(await reader.addToLibrary(userIdOf(req), parseId(req.params.comicId)))
  })

  router.delete('/:comicId', rateLimiters.write, async (req, res) => {
    res.json(await reader.removeFromLibrary(userIdOf(req), parseId(req.params.comicId)))
  })

  return router
}
