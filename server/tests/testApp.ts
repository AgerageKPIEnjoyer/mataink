import type { Express } from 'express'
import pg from 'pg'
import { createApp } from '../src/app.js'
import type { AppDependencies } from '../src/app.js'
import { loadAuthConfig } from '../src/config/auth.js'
import type { PaymentConfig } from '../src/config/payment.js'
import { loadStorageConfig } from '../src/config/storage.js'
import type { StorageClient } from '../src/integrations/storage/storageClient.js'
import { createStorageClient } from '../src/integrations/storage/storageClient.js'
import { createLoggerWithSink } from '../src/logger.js'
import type { RateLimitSettings } from '../src/middleware/rateLimit.js'
import { testDatabaseUrl } from './testDb.js'

const unlimited = { windowMs: 60_000, limit: 10_000 }
export const NO_RATE_LIMITS: RateLimitSettings = {
  login: unlimited,
  register: unlimited,
  refresh: unlimited,
  read: unlimited,
  view: unlimited,
  topUp: unlimited,
  purchase: unlimited,
  sandbox: unlimited,
  webhook: unlimited,
  upload: unlimited,
  write: unlimited,
  account: unlimited,
}

// Nothing listens at this address: tests that deliver sandbox webhooks pass the address of their own server.
export const paymentConfig: PaymentConfig = {
  webhookSecret: 'test-webhook-secret-test-webhook-secret-1',
  sandbox: true,
  webhookBaseUrl: 'http://127.0.0.1:1',
}

// Signing a link is local arithmetic: nothing here talks to the storage service.
export const testStorage = createStorageClient(loadStorageConfig())

export const authConfig = loadAuthConfig({ JWT_SECRET: 'test-secret-test-secret-test-secret-1234' })

export const createTestPool = (): pg.Pool => new pg.Pool({ connectionString: testDatabaseUrl() })

export interface TestApp {
  app: Express
  /** Everything the application logged. */
  logLines: string[]
}

export function createTestApp(
  pool: pg.Pool,
  overrides: {
    config?: Partial<AppDependencies['config']>
    rateLimits?: RateLimitSettings
    storage?: StorageClient
    uploadTmpDir?: string
  } = {},
): TestApp {
  const logLines: string[] = []
  const app = createApp({
    config: { auth: authConfig, cookieSecure: false, payment: paymentConfig, trustProxy: false, ...overrides.config },
    pool,
    storage: overrides.storage ?? testStorage,
    uploadTmpDir: overrides.uploadTmpDir,
    logger: createLoggerWithSink((_level, line) => logLines.push(line)),
    rateLimits: overrides.rateLimits ?? NO_RATE_LIMITS,
  })
  return { app, logLines }
}
