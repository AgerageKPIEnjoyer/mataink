import type { Express } from 'express'
import pg from 'pg'
import { createApp } from '../src/app.js'
import type { AppDependencies } from '../src/app.js'
import { loadAuthConfig } from '../src/config/auth.js'
import { loadStorageConfig } from '../src/config/storage.js'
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
  overrides: { config?: Partial<AppDependencies['config']>; rateLimits?: RateLimitSettings } = {},
): TestApp {
  const logLines: string[] = []
  const app = createApp({
    config: { auth: authConfig, isProduction: false, trustProxy: false, ...overrides.config },
    pool,
    storage: testStorage,
    logger: createLoggerWithSink((_level, line) => logLines.push(line)),
    rateLimits: overrides.rateLimits ?? NO_RATE_LIMITS,
  })
  return { app, logLines }
}
