import request from 'supertest'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestApp, createTestPool } from './testApp.js'

const pool = createTestPool()

afterAll(() => pool.end())

describe('GET /api/health', () => {
  it('returns ok', async () => {
    const res = await request(createTestApp(pool).app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok' })
  })

  it('sends the Helmet security headers', async () => {
    const res = await request(createTestApp(pool).app).get('/api/health')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['strict-transport-security']).toBeDefined()
    expect(res.headers['x-powered-by']).toBeUndefined()
  })

  it('answers unknown routes with a JSON 404', async () => {
    const res = await request(createTestApp(pool).app).get('/api/nothing-here')
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })
})
