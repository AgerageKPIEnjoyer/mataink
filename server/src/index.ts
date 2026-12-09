import { createApp } from './app.js'
import { loadConfig } from './config/env.js'
import { loadStorageConfig } from './config/storage.js'
import { createOutageTracker } from './db/outageTracker.js'
import { createPool, startPool } from './db/pool.js'
import { createTransactionRunner } from './db/transaction.js'
import { createSmtpMailClient } from './integrations/mail/mailClient.js'
import { createStorageClient } from './integrations/storage/storageClient.js'
import { createEmailJob } from './jobs/emailJob.js'
import { createPublicationJob } from './jobs/publicationJob.js'
import { startJob } from './jobs/scheduler.js'
import { createLogger } from './logger.js'
import { createComicRepository } from './repositories/comicRepository.js'
import { createUserRepository } from './repositories/userRepository.js'
import { createEmailDelivery } from './services/emailDelivery.js'
import { createModerationService } from './services/moderationService.js'
import { createNotificationService } from './services/notificationService.js'
import { createStorageService } from './services/storageService.js'

const config = loadConfig()
const logger = createLogger(config.logDir)
const dbOutage = createOutageTracker()
const pool = createPool(config.databaseUrl, logger, config.dbPoolMax, dbOutage)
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
void startPool(pool, config.dbPoolMax, logger, dbOutage)

// Background jobs run in this process. They are started here and not in createApp, so tests have no timers.
const users = createUserRepository(pool)
const moderation = createModerationService({
  comics: createComicRepository(pool),
  storage: createStorageService(storage, undefined, logger),
  notifications: createNotificationService({ users }),
  runInTransaction: createTransactionRunner(pool),
  logger,
})
startJob(
  createPublicationJob(() => moderation.publishDueEpisodes(), logger),
  config.publishJobIntervalSeconds * 1000,
  logger,
)

if (config.mail) {
  const delivery = createEmailDelivery({ users, mail: createSmtpMailClient(config.mail), logger })
  startJob(createEmailJob(() => delivery.deliverPending()), config.mail.jobIntervalSeconds * 1000, logger)
} else {
  logger.info('email_disabled')
}
