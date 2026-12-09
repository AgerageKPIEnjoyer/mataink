import express from 'express'
import type { Express } from 'express'
import helmet from 'helmet'
import type pg from 'pg'
import type { HealthResponse } from '@mataink/shared'
import type { AppConfig } from './config/env.js'
import { createAuthController } from './controllers/authController.js'
import { createAuthorController } from './controllers/authorController.js'
import { createCatalogController } from './controllers/catalogController.js'
import {
  createFinanceController,
  createPaymentWebhookController,
  createSandboxPaymentController,
} from './controllers/financeController.js'
import { createModerationController } from './controllers/moderationController.js'
import { createNotificationController, createProfileController } from './controllers/userController.js'
import { createLibraryController, createReaderController } from './controllers/readerController.js'
import { createTransactionRunner } from './db/transaction.js'
import { createSandboxGateway, WEBHOOK_PATH } from './integrations/payment/sandboxGateway.js'
import type { StorageClient } from './integrations/storage/storageClient.js'
import type { Logger } from './logger.js'
import { createOptionalAuth, createRequireAuth, requireAuthor } from './middleware/auth.js'
import { limitSmallBody, SMALL_BODY_MAX_BYTES } from './middleware/bodyLimit.js'
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { createRateLimiters, DEFAULT_RATE_LIMITS } from './middleware/rateLimit.js'
import type { RateLimitSettings } from './middleware/rateLimit.js'
import { createComicRepository } from './repositories/comicRepository.js'
import { createFinanceRepository } from './repositories/financeRepository.js'
import { createUserRepository } from './repositories/userRepository.js'
import { createCatalogService } from './services/catalogService.js'
import { createModerationService } from './services/moderationService.js'
import { createNotificationService } from './services/notificationService.js'
import { createReaderService } from './services/readerService.js'
import { createSecurityService } from './services/securityService.js'
import { createStorageService } from './services/storageService.js'
import { createAccessTokenService } from './services/tokens.js'
import { createTransactionService } from './services/transactionService.js'

export interface AppDependencies {
  config: Pick<AppConfig, 'auth' | 'cookieSecure' | 'payment' | 'trustProxy'>
  pool: pg.Pool
  logger: Logger
  storage: StorageClient
  rateLimits?: RateLimitSettings
  /** Where uploaded archives wait while they are checked; the system's temporary directory when omitted. */
  uploadTmpDir?: string
}

export function createApp({
  config,
  pool,
  logger,
  storage,
  rateLimits = DEFAULT_RATE_LIMITS,
  uploadTmpDir,
}: AppDependencies): Express {
  const accessTokens = createAccessTokenService(config.auth)
  const rateLimiters = createRateLimiters(rateLimits, logger)
  const comics = createComicRepository(pool)
  const users = createUserRepository(pool)
  const storageService = createStorageService(storage, undefined, logger)
  const runInTransaction = createTransactionRunner(pool)
  const security = createSecurityService({
    users,
    runInTransaction,
    accessTokens,
    refreshTokenTtlSeconds: config.auth.refreshTokenTtlSeconds,
    logger,
    storage: storageService,
    findUnreferencedKeys: (keys) => comics.findUnreferencedKeys(keys),
  })
  const notifications = createNotificationService({ users })
  const moderation = createModerationService({
    comics,
    storage: storageService,
    notifications,
    runInTransaction,
    logger,
  })
  // The only gateway is the emulated one; a real provider would replace it behind the same PaymentGateway interface.
  const gateway = createSandboxGateway(config.payment)
  const transactions = createTransactionService({
    finance: createFinanceRepository(pool),
    comics,
    notifications,
    gateway,
    sandbox: config.payment.sandbox ? gateway : null,
    runInTransaction,
    logger,
  })

  const app = express()
  app.disable('x-powered-by')
  // Decides which address req.ip (and therefore the rate limits) sees behind a reverse proxy.
  app.set('trust proxy', config.trustProxy)
  app.use(helmet())
  // Before the JSON parser: the webhook signature is checked against the raw bytes.
  app.use(WEBHOOK_PATH, createPaymentWebhookController({ transactions, rateLimiters }))
  app.use(
    limitSmallBody((req) => Boolean(req.is('application/json'))),
    express.json({ limit: SMALL_BODY_MAX_BYTES, inflate: false }),
  )

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' }
    res.json(body)
  })

  app.use(
    '/api/auth',
    createAuthController({
      security,
      requireAuth: createRequireAuth(accessTokens),
      rateLimiters,
      secureCookie: config.cookieSecure,
      refreshTokenTtlSeconds: config.auth.refreshTokenTtlSeconds,
    }),
  )

  app.use(
    '/api/profile',
    createProfileController({
      security,
      requireAuth: createRequireAuth(accessTokens),
      rateLimiters,
      logger,
      uploadTmpDir,
    }),
  )

  app.use(
    '/api/notifications',
    createNotificationController({ notifications, requireAuth: createRequireAuth(accessTokens), rateLimiters }),
  )

  const finance = { transactions, requireAuth: createRequireAuth(accessTokens), rateLimiters }
  if (config.payment.sandbox) {
    app.use('/api/sandbox', createSandboxPaymentController(finance))
  }

  const catalog = createCatalogService({ comics, storage: storageService, runInTransaction, logger })
  const reader = createReaderService({ comics, storage: storageService })
  const requireAuth = createRequireAuth(accessTokens)
  app.use('/api/library', createLibraryController({ reader, requireAuth, rateLimiters }))
  app.use(
    '/api/author',
    createAuthorController({
      security,
      catalog,
      moderation,
      transactions,
      requireAuth,
      requireAuthor: requireAuthor((userId) => security.isAuthor(userId)),
      rateLimiters,
      logger,
      uploadTmpDir,
    }),
  )

  app.use('/api/moderation', createModerationController({ moderation, requireAuth, rateLimiters }))

  const optionalAuth = createOptionalAuth(accessTokens)
  app.use(
    '/api',
    createCatalogController({
      catalog,
      optionalAuth,
      rateLimiters,
    }),
    createReaderController({
      reader,
      optionalAuth,
      requireAuth,
      rateLimiters,
    }),
    createFinanceController(finance),
  )

  app.use(notFoundHandler)
  app.use(createErrorHandler(logger))

  return app
}
