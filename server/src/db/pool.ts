import pg from 'pg'
import { describeError } from '../logger.js'
import type { Logger } from '../logger.js'
import type { OutageTracker } from './outageTracker.js'

// PostgreSQL loads the Ukrainian dictionary the first time a connection needs it: about 0.9 s and +68 MB of memory
// per connection (measured, see README). Every new connection pays this once, here, instead of in a user's search.
const WARM_UP_SQL = "SELECT to_tsvector('uk_en', 'прогрів словника')"

export function createPool(connectionString: string, logger: Logger, max: number, outage: OutageTracker): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 5000,
    // Warmed connections are kept: closing an idle one would throw its loaded dictionary away.
    idleTimeoutMillis: 0,
  })
  // Without a listener, an error on an idle connection would crash the process.
  pool.on('error', (error) => {
    outage.markFailed()
    logger.error('db_connection_error', describeError(error))
  })
  // Queued first on the new connection, so the query that asked for it simply waits behind the warm-up.
  pool.on('connect', (client) => {
    // A new connection is proof that the database answers again; the first one after an error is logged, none later.
    if (outage.markWorking()) logger.info('db_connection_restored')
    client.query(WARM_UP_SQL).catch((error: unknown) => logger.error('db_warm_up_failed', describeError(error)))
  })
  return pool
}

/**
 * Opens every connection of the pool at startup and waits for its warm-up, then logs how long it took.
 * The API keeps running if the database is not reachable yet.
 */
export async function startPool(pool: pg.Pool, size: number, logger: Logger, outage: OutageTracker): Promise<void> {
  const started = Date.now()
  try {
    const clients = await Promise.all(Array.from({ length: size }, () => pool.connect()))
    // Queries on a connection run in order, so this returns after its warm-up has finished.
    await Promise.all(clients.map((client) => client.query('SELECT 1')))
    clients.forEach((client) => client.release())
    logger.info('db_connected', { connections: size, warmUpMs: Date.now() - started })
  } catch (error) {
    outage.markFailed()
    logger.error('db_connection_failed', describeError(error))
  }
}
