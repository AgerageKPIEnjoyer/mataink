import express from 'express'
import type { Express } from 'express'
import helmet from 'helmet'
import type pg from 'pg'
import type { HealthResponse } from '@mataink/shared'
import type { AppConfig } from './config/env.js'
import { createAuthController } from './controllers/authController.js'
import { createCatalogController } from './controllers/catalogController.js'
import {
  createFinanceController,
  createPaymentWebhookController,
  createSandboxPaymentController,
} from './controllers/financeController.js'
import { createReaderController } from './controllers/readerController.js'
import { createTransactionRunner } from './db/transaction.js'
import { createSandboxGateway, WEBHOOK_PATH } from './integrations/payment/sandboxGateway.js'
import type { StorageClient } from './integrations/storage/storageClient.js'
import type { Logger } from './logger.js'
import { createOptionalAuth, createRequireAuth } from './middleware/auth.js'
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { createRateLimiters, DEFAULT_RATE_LIMITS } from './middleware/rateLimit.js'
import type { RateLimitSettings } from './middleware/rateLimit.js'
import { createComicRepository } from './repositories/comicRepository.js'
import { createFinanceRepository } from './repositories/financeRepository.js'
import { createUserRepository } from './repositories/userRepository.js'
import { createCatalogService } from './services/catalogService.js'
import { createNotificationService } from './services/notificationService.js'
import { createReaderService } from './services/readerService.js'
import { createSecurityService } from './services/securityService.js'
import { createStorageService } from './services/storageService.js'
import { createAccessTokenService } from './services/tokens.js'
import { createTransactionService } from './services/transactionService.js'

export interface AppDependencies {
  config: Pick<AppConfig, 'auth' | 'isProduction' | 'payment' | 'trustProxy'>
  pool: pg.Pool
  logger: Logger
  storage: StorageClient
  rateLimits?: RateLimitSettings
}

export function createApp({
  config,
  pool,
  logger,
  storage,
  rateLimits = DEFAULT_RATE_LIMITS,
}: AppDependencies): Express {
  const accessTokens = createAccessTokenService(config.auth)
  const rateLimiters = createRateLimiters(rateLimits, logger)
  const comics = createComicRepository(pool)
  const users = createUserRepository(pool)
  const storageService = createStorageService(storage)
  const runInTransaction = createTransactionRunner(pool)
  const security = createSecurityService({
    users,
    runInTransaction,
    accessTokens,
    refreshTokenTtlSeconds: config.auth.refreshTokenTtlSeconds,
    logger,
  })
  // The only gateway is the emulated one; a real provider would replace it behind the same PaymentGateway interface.
  const gateway = createSandboxGateway(config.payment)
  const transactions = createTransactionService({
    finance: createFinanceRepository(pool),
    comics,
    notifications: createNotificationService({ users }),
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
  app.use(express.json({ limit: '10kb' }))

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
      secureCookie: config.isProduction,
      refreshTokenTtlSeconds: config.auth.refreshTokenTtlSeconds,
    }),
  )

  const finance = { transactions, requireAuth: createRequireAuth(accessTokens), rateLimiters }
  if (config.payment.sandbox) {
    app.use('/api/sandbox', createSandboxPaymentController(finance))
  }

  const optionalAuth = createOptionalAuth(accessTokens)
  app.use(
    '/api',
    createCatalogController({
      catalog: createCatalogService({ comics, storage: storageService }),
      optionalAuth,
      rateLimiters,
    }),
    createReaderController({
      reader: createReaderService({ comics, storage: storageService }),
      optionalAuth,
      rateLimiters,
    }),
    createFinanceController(finance),
  )

  app.use(notFoundHandler)
  app.use(createErrorHandler(logger))

  return app
}
