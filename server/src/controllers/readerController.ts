import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { libraryQuerySchema, ratingBodySchema } from '@mataink/shared'
import { unauthorizedError } from '../errors.js'
import { requireRole } from '../middleware/auth.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { ReaderService } from '../services/readerService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface ReaderControllerDependencies {
  reader: ReaderService
  optionalAuth: RequestHandler
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

function userIdOf(req: Request): number {
  if (!req.auth) {
    throw unauthorizedError()
  }
  return req.auth.userId
}

/** For answers that hold the viewer's own state: no cache, private or shared, keeps them. */
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
}

/** Reading mode endpoints; mounted under /api. */
export function createReaderController({
  reader,
  optionalAuth,
  requireAuth,
  rateLimiters,
}: ReaderControllerDependencies): Router {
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

  // The reader's own rating. Only readers rate (a moderator is not one, ТЗ 4.1.2-23), authors included, except their own
  // comic. noStore comes first, so that the refusals of the checks after it are not stored either.
  router.put('/comics/:comicId/rating', noStore, requireAuth, requireRole('reader'), rateLimiters.write, async (req, res) => {
    const { rating } = parseInput(ratingBodySchema, req.body)
    res.json(await reader.setRating(userIdOf(req), parseId(req.params.comicId), rating))
  })

  router.delete('/comics/:comicId/rating', noStore, requireAuth, requireRole('reader'), rateLimiters.write, async (req, res) => {
    res.json(await reader.clearRating(userIdOf(req), parseId(req.params.comicId)))
  })

  // The reader's like of an episode; the same rules of access as for the rating.
  router.put(
    '/comics/:comicId/episodes/:number/like',
    noStore,
    requireAuth,
    requireRole('reader'),
    rateLimiters.write,
    async (req, res) => {
      res.json(await reader.likeEpisode(userIdOf(req), parseId(req.params.comicId), parseId(req.params.number)))
    },
  )

  router.delete(
    '/comics/:comicId/episodes/:number/like',
    noStore,
    requireAuth,
    requireRole('reader'),
    rateLimiters.write,
    async (req, res) => {
      res.json(await reader.unlikeEpisode(userIdOf(req), parseId(req.params.comicId), parseId(req.params.number)))
    },
  )

  return router
}

export interface LibraryControllerDependencies {
  reader: ReaderService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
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
