import { Router } from 'express'
import type { RequestHandler } from 'express'
import { comicListQuerySchema, episodeListQuerySchema } from '@mataink/shared'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { CatalogService } from '../services/catalogService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface CatalogControllerDependencies {
  catalog: CatalogService
  optionalAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

/** Public endpoints; mounted under /api. */
export function createCatalogController({ catalog, optionalAuth, rateLimiters }: CatalogControllerDependencies): Router {
  const router = Router()
  const { read } = rateLimiters

  router.get('/genres', read, async (_req, res) => {
    res.json(await catalog.listGenres())
  })

  router.get('/comics', read, async (req, res) => {
    res.json(await catalog.listComics(parseInput(comicListQuerySchema, req.query)))
  })

  // The next routes depend on who is asking (hidden comics, purchased episodes).
  router.get('/comics/:comicId', read, optionalAuth, async (req, res) => {
    // The library state and the rating are the viewer's own.
    res.set('Cache-Control', 'private, no-store')
    res.json(await catalog.getComic(parseId(req.params.comicId), req.auth))
  })

  router.get('/comics/:comicId/episodes', read, optionalAuth, async (req, res) => {
    // Purchased episodes and (later) likes are the viewer's own.
    res.set('Cache-Control', 'private, no-store')
    const query = parseInput(episodeListQuerySchema, req.query)
    res.json(await catalog.listEpisodes(parseId(req.params.comicId), req.auth, query))
  })

  return router
}
