import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config/env.js'

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5433/db', JWT_SECRET: 'x'.repeat(40) }

describe('PG_POOL_MAX', () => {
  it('defaults to 5 connections', () => {
    expect(loadConfig(base).dbPoolMax).toBe(5)
    expect(loadConfig({ ...base, PG_POOL_MAX: '' }).dbPoolMax).toBe(5)
  })

  it('can be set', () => {
    expect(loadConfig({ ...base, PG_POOL_MAX: '12' }).dbPoolMax).toBe(12)
  })

  it.each(['0', '-1', '51', '2.5', 'many'])('rejects %s', (value) => {
    expect(() => loadConfig({ ...base, PG_POOL_MAX: value })).toThrow('PG_POOL_MAX')
  })
})
