// The signed-in user's own settings (ТЗ 4.1.2-04): for every role. The password change is in authController.ts.
import { tmpdir } from 'node:os'
import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { AVATAR_MAX_BYTES, MEDIA_MESSAGES, profileUpdateSchema } from '@mataink/shared'
import { unauthorizedError, validationError } from '../errors.js'
import { readMultipart } from '../middleware/multipart.js'
import type { MultipartSpec } from '../middleware/multipart.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { SecurityService } from '../services/securityService.js'
import { parseInput } from '../validation/parse.js'

export interface ProfileControllerDependencies {
  security: SecurityService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
  uploadTmpDir?: string
}

function userIdOf(req: Request): number {
  if (!req.auth) {
    throw unauthorizedError()
  }
  return req.auth.userId
}

/** Mounted under /api/profile. Every answer is the user as it is now. */
export function createProfileController({
  security,
  requireAuth,
  rateLimiters,
  uploadTmpDir = tmpdir(),
}: ProfileControllerDependencies): Router {
  const router = Router()
  const avatarForm: MultipartSpec = {
    fields: [],
    file: {
      name: 'avatar',
      maxBytes: AVATAR_MAX_BYTES,
      storage: 'memory',
      required: true,
      tooLargeMessage: MEDIA_MESSAGES.avatarTooLarge,
    },
    tmpDir: uploadTmpDir,
  }

  // Personal data.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireAuth)

  router.patch('/', rateLimiters.account, async (req, res) => {
    const update = parseInput(profileUpdateSchema, req.body)
    res.json(await security.updateProfile(userIdOf(req), update, { ip: req.ip, userAgent: req.get('user-agent') }))
  })

  router.put('/avatar', rateLimiters.write, async (req, res) => {
    const userId = userIdOf(req)
    const form = await readMultipart(req, avatarForm)
    try {
      if (form.file?.kind !== 'memory') {
        throw validationError({ avatar: MEDIA_MESSAGES.fileRequired })
      }
      res.json(await security.setAvatar(userId, form.file.bytes))
    } finally {
      await form.dispose()
    }
  })

  router.delete('/avatar', rateLimiters.write, async (req, res) => {
    res.json(await security.removeAvatar(userIdOf(req)))
  })

  return router
}
