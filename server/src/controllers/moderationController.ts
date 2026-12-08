// Moderation endpoints (ТЗ 4.1.2-15 .. 4.1.2-19). Mounted under /api/moderation; every route is for the moderator only.
import { Router } from 'express'
import type { RequestHandler } from 'express'
import { moderationQueueQuerySchema, verdictSchema } from '@mataink/shared'
import { unauthorizedError } from '../errors.js'
import { requireRole } from '../middleware/auth.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { ModerationService } from '../services/moderationService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface ModerationControllerDependencies {
  moderation: ModerationService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

export function createModerationController({
  moderation,
  requireAuth,
  rateLimiters,
}: ModerationControllerDependencies): Router {
  const router = Router()

  // Unpublished material and links to it: not for any cache.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireAuth, requireRole('moderator'))

  router.get('/queue', rateLimiters.read, async (req, res) => {
    res.json(await moderation.listQueue(parseInput(moderationQueueQuerySchema, req.query)))
  })

  router.get('/episodes/:id', rateLimiters.read, async (req, res) => {
    res.json(await moderation.inspectEpisode(parseId(req.params.id)))
  })

  router.post('/episodes/:id/verdict', rateLimiters.write, async (req, res) => {
    if (!req.auth) {
      throw unauthorizedError()
    }
    const input = parseInput(verdictSchema, req.body)
    res.json(await moderation.decide(req.auth.userId, parseId(req.params.id), input))
  })

  return router
}
