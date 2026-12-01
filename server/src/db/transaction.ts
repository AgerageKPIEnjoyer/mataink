import type pg from 'pg'

/** What repositories need to run a query: the pool, or the client of an open transaction. */
export type Queryable = Pick<pg.Pool, 'query'>

export type TransactionRunner = <T>(work: (tx: Queryable) => Promise<T>) => Promise<T>

/** Commits when the callback resolves, rolls back when it throws. */
export function createTransactionRunner(pool: pg.Pool): TransactionRunner {
  return async (work) => {
    const client = await pool.connect()
    let broken = false
    try {
      await client.query('BEGIN')
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        // The connection is unusable; it is discarded below instead of returning to the pool.
        broken = true
      })
      throw error
    } finally {
      client.release(broken)
    }
  }
}
