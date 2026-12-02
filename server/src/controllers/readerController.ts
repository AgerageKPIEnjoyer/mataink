import { Router } from 'express'
import type { RequestHandler } from 'express'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { ReaderService } from '../services/readerService.js'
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
