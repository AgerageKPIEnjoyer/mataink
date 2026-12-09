// The signed-in user's own settings (ТЗ 4.1.2-04) and notifications (ТЗ 4.1.5): for every role. The password change
// is in authController.ts.
import { tmpdir } from 'node:os'
import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { AVATAR_MAX_BYTES, MEDIA_MESSAGES, notificationListQuerySchema, profileUpdateSchema } from '@mataink/shared'
import { unauthorizedError, validationError } from '../errors.js'
import type { Logger } from '../logger.js'
import type { MultipartSpec } from '../middleware/multipart.js'
import { readUpload } from '../middleware/uploadAudit.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { NotificationService } from '../services/notificationService.js'
import type { SecurityService } from '../services/securityService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface ProfileControllerDependencies {
  security: SecurityService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
  logger: Logger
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
  logger,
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
    const form = await readUpload(logger, req, avatarForm, userId, 'avatar')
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

export interface NotificationControllerDependencies {
  notifications: NotificationService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

/** Mounted under /api/notifications. Everyone sees and changes only their own. */
export function createNotificationController({
  notifications,
  requireAuth,
  rateLimiters,
}: NotificationControllerDependencies): Router {
  const router = Router()

  // Personal data, and a counter that must never come from a cache.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireAuth)

  router.get('/', rateLimiters.read, async (req, res) => {
    const { page } = parseInput(notificationListQuerySchema, req.query)
    res.json(await notifications.list(userIdOf(req), page))
  })

  router.get('/unread-count', rateLimiters.read, async (req, res) => {
    res.json(await notifications.unreadCount(userIdOf(req)))
  })

  router.post('/read-all', rateLimiters.write, async (req, res) => {
    res.json(await notifications.markAllRead(userIdOf(req)))
  })

  router.post('/:id/read', rateLimiters.write, async (req, res) => {
    res.json(await notifications.markRead(userIdOf(req), parseId(req.params.id)))
  })

  return router
}
