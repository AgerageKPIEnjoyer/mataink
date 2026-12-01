import pg from 'pg'
import { describeError } from '../logger.js'
import type { Logger } from '../logger.js'

export function createPool(connectionString: string, logger: Logger): pg.Pool {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 })
  // Without a listener, an error on an idle connection would crash the process.
  pool.on('error', (error) => logger.error('db_connection_error', describeError(error)))
  return pool
}

/** Logs whether the database is reachable at startup. The API keeps running either way. */
export async function logDatabaseState(pool: pg.Pool, logger: Logger): Promise<void> {
  try {
    const client = await pool.connect()
    client.release()
    logger.info('db_connected')
  } catch (error) {
    logger.error('db_connection_failed', describeError(error))
  }
}
