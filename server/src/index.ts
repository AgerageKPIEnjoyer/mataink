import { createApp } from './app.js'
import { loadConfig } from './config/env.js'
import { loadStorageConfig } from './config/storage.js'
import { createPool, startPool } from './db/pool.js'
import { createStorageClient } from './integrations/storage/storageClient.js'
import { createLogger } from './logger.js'

const config = loadConfig()
const logger = createLogger(config.logDir)
const pool = createPool(config.databaseUrl, logger, config.dbPoolMax)
const storage = createStorageClient(loadStorageConfig())

if (config.payment.sandbox) {
  logger.warn('payment_sandbox_enabled')
}

const server = createApp({ config, pool, logger, storage }).listen(config.port, (error) => {
  if (error) {
    throw error
  }
  logger.info('server_started', { port: config.port })
})
// Node gives a whole request 5 minutes by default. A 200 MB archive over a slow uplink needs longer; the size limits
// and the rate limits are what bound an upload, not this timer.
server.requestTimeout = 30 * 60_000
void startPool(pool, config.dbPoolMax, logger)
