// requireAuth and requireRole on test-only routes. No database needed.
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createLoggerWithSink } from '../src/logger.js'
import { createRequireAuth, requireRole } from '../src/middleware/auth.js'
import { createErrorHandler } from '../src/middleware/errorHandler.js'
import { createAccessTokenService } from '../src/services/tokens.js'
import { authConfig } from './testApp.js'

const accessTokens = createAccessTokenService(authConfig)
const requireAuth = createRequireAuth(accessTokens)

const app = express()
app.get('/any-user', requireAuth, (req, res) => {
  res.json(req.auth)
})
app.get('/moderator-only', requireAuth, requireRole('moderator'), (_req, res) => {
  res.sendStatus(204)
})
app.get('/role-without-auth', requireRole('reader'), (_req, res) => {
  res.sendStatus(204)
})
app.use(createErrorHandler(createLoggerWithSink(() => {})))

const get = (path: string, token?: string) => {
  const req = request(app).get(path)
  return token ? req.set('Authorization', `Bearer ${token}`) : req
}

const reader = accessTokens.sign({ userId: 7, role: 'reader' })
const moderator = accessTokens.sign({ userId: 1, role: 'moderator' })

describe('requireAuth', () => {
  it('passes a valid token and exposes the user', async () => {
    const res = await get('/any-user', reader)

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ userId: 7, role: 'reader' })
  })

  const claims = { role: 'moderator' }
  const options = { subject: '1', expiresIn: 60 }

  it.each([
    ['no token', undefined],
    ['an expired token', jwt.sign(claims, authConfig.jwtSecret, { ...options, expiresIn: -10 })],
    ['a token signed with another secret', jwt.sign(claims, 'x'.repeat(40), options)],
    ['an unsigned token', jwt.sign(claims, null, { ...options, algorithm: 'none' })],
    ['a token with another algorithm', jwt.sign(claims, authConfig.jwtSecret, { ...options, algorithm: 'HS512' })],
    ['a token that never expires', jwt.sign(claims, authConfig.jwtSecret, { subject: '1' })],
    ['a token with an unknown role', jwt.sign({ role: 'admin' }, authConfig.jwtSecret, options)],
  ])('answers 401 to %s', async (_case, token) => {
    const res = await get('/any-user', token)

    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  })

  it('issues tokens that live 15 minutes', () => {
    const payload = jwt.decode(reader) as jwt.JwtPayload
    expect(payload.exp! - payload.iat!).toBe(900)
  })
})

describe('requireRole', () => {
  it('allows the listed role', async () => {
    expect((await get('/moderator-only', moderator)).status).toBe(204)
  })

  it('answers 403 to another role', async () => {
    const res = await get('/moderator-only', reader)

    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('FORBIDDEN')
  })

  it('answers 401 when nobody is authenticated', async () => {
    expect((await get('/role-without-auth')).status).toBe(401)
  })
})
