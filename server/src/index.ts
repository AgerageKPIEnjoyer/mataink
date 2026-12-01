import { createApp } from './app.js'
import { loadConfig } from './config/env.js'
import { createPool, logDatabaseState } from './db/pool.js'
import { createLogger } from './logger.js'

const config = loadConfig()
const logger = createLogger(config.logDir)
const pool = createPool(config.databaseUrl, logger)

createApp({ config, pool, logger }).listen(config.port, (error) => {
  if (error) {
    throw error
  }
  logger.info('server_started', { port: config.port })
})
void logDatabaseState(pool, logger)
