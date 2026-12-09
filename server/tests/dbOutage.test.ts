// The return of the database is logged exactly once (ТЗ 4.5.2-02): the state logic, and the thin pool wiring around it.
import type pg from 'pg'
import { afterEach, describe, expect, it } from 'vitest'
import { createOutageTracker } from '../src/db/outageTracker.js'
import { createPool, startPool } from '../src/db/pool.js'
import { createLoggerWithSink } from '../src/logger.js'

describe('the outage tracker', () => {
  it('says nothing while the database is healthy', () => {
    const outage = createOutageTracker()
    expect([outage.markWorking(), outage.markWorking(), outage.markWorking()]).toEqual([false, false, false])
  })

  it('reports the end of an outage once', () => {
    const outage = createOutageTracker()
    outage.markFailed()
    expect([outage.markWorking(), outage.markWorking(), outage.markWorking()]).toEqual([true, false, false])
  })

  it('counts many errors in a row as one outage', () => {
    const outage = createOutageTracker()
    for (let i = 0; i < 5; i += 1) outage.markFailed()
    expect([outage.markWorking(), outage.markWorking()]).toEqual([true, false])
  })

  it('reports every new outage once more', () => {
    const outage = createOutageTracker()
    outage.markFailed()
    expect(outage.markWorking()).toBe(true)
    expect(outage.markWorking()).toBe(false)
    outage.markFailed()
    outage.markFailed()
    expect([outage.markWorking(), outage.markWorking()]).toEqual([true, false])
  })

  it('does not end an outage that has not ended: a failure after a working connection starts a new one', () => {
    const outage = createOutageTracker()
    outage.markFailed()
    expect(outage.markWorking()).toBe(true)
    outage.markFailed()
    expect(outage.markWorking()).toBe(true)
  })
})

describe('the pool wiring', () => {
  const pools: pg.Pool[] = []
  afterEach(async () => {
    await Promise.all(pools.splice(0).map((pool) => pool.end()))
  })

  // Nothing listens at this address: the pool is driven by the events it would emit.
  const UNREACHABLE = 'postgresql://nobody:secret@127.0.0.1:1/none'
  const warmClient = { query: () => Promise.resolve() } as unknown as pg.PoolClient

  function setup() {
    const lines: string[] = []
    const logger = createLoggerWithSink((_level, line) => lines.push(line))
    const outage = createOutageTracker()
    const pool = createPool(UNREACHABLE, logger, 2, outage)
    pools.push(pool)
    const events = () => lines.map((line) => (JSON.parse(line) as { event: string }).event)
    return { pool, logger, outage, events }
  }

  it('logs db_connection_restored once after db_connection_error, and nothing while healthy', () => {
    const { pool, events } = setup()
    pool.emit('connect', warmClient)
    pool.emit('connect', warmClient)
    expect(events()).toEqual([])

    pool.emit('error', new Error('terminating connection due to administrator command'))
    pool.emit('error', new Error('terminating connection due to administrator command'))
    pool.emit('connect', warmClient)
    pool.emit('connect', warmClient)
    pool.emit('connect', warmClient)

    expect(events()).toEqual(['db_connection_error', 'db_connection_error', 'db_connection_restored'])
  })

  it('logs a second restore after a second outage', () => {
    const { pool, events } = setup()
    pool.emit('error', new Error('first'))
    pool.emit('connect', warmClient)
    pool.emit('error', new Error('second'))
    pool.emit('connect', warmClient)
    expect(events()).toEqual([
      'db_connection_error',
      'db_connection_restored',
      'db_connection_error',
      'db_connection_restored',
    ])
  })

  it('logs the restore after a failed start as well', async () => {
    const { pool, logger, outage, events } = setup()
    await startPool(pool, 1, logger, outage)
    expect(events()).toEqual(['db_connection_failed'])

    pool.emit('connect', warmClient)
    pool.emit('connect', warmClient)
    expect(events()).toEqual(['db_connection_failed', 'db_connection_restored'])
  })

  it('writes no address, user or password of the database into the restore record', () => {
    const lines: string[] = []
    const logger = createLoggerWithSink((_level, line) => lines.push(line))
    const pool = createPool(UNREACHABLE, logger, 1, createOutageTracker())
    pools.push(pool)
    pool.emit('error', new Error('boom'))
    pool.emit('connect', warmClient)
    const restored = lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((r) => r.event === 'db_connection_restored')
    expect(Object.keys(restored ?? {}).sort()).toEqual(['event', 'level', 'time'])
    expect(lines.join('\n')).not.toMatch(/secret|nobody|127\.0\.0\.1/)
  })
})
