import { Router } from 'express'
import type { CookieOptions, Request, RequestHandler, Response } from 'express'
import { loginSchema, passwordChangeSchema, registerSchema } from '@mataink/shared'
import { AppError, unauthorizedError } from '../errors.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { RequestContext, SecurityService, Session } from '../services/securityService.js'
import { parseInput } from '../validation/parse.js'
import { readCookie } from './cookies.js'

export const REFRESH_COOKIE_NAME = 'mataink_refresh'
// The cookie is sent only to the endpoints that need it.
const REFRESH_COOKIE_PATH = '/api/auth'

export interface AuthControllerDependencies {
  security: SecurityService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
  secureCookie: boolean
  refreshTokenTtlSeconds: number
}

const requestContext = (req: Request): RequestContext => ({ ip: req.ip, userAgent: req.get('user-agent') })

export function createAuthController(deps: AuthControllerDependencies): Router {
  const { security, requireAuth, rateLimiters } = deps
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: deps.secureCookie,
    path: REFRESH_COOKIE_PATH,
  }

  const sendSession = (res: Response, status: number, session: Session): void => {
    res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, {
      ...cookieOptions,
      maxAge: deps.refreshTokenTtlSeconds * 1000,
    })
    res.status(status).json(session.response)
  }

  const router = Router()

  // Responses with tokens or personal data must not be cached.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.post('/register', rateLimiters.register, async (req, res) => {
    const input = parseInput(registerSchema, req.body)
    sendSession(res, 201, await security.register(input.email, input.password, requestContext(req)))
  })

  router.post('/login', rateLimiters.login, async (req, res) => {
    const input = parseInput(loginSchema, req.body)
    sendSession(res, 200, await security.login(input.email, input.password, requestContext(req)))
  })

  router.post('/refresh', rateLimiters.refresh, async (req, res) => {
    const token = readCookie(req.headers.cookie, REFRESH_COOKIE_NAME)
    try {
      sendSession(res, 200, await security.refresh(token, requestContext(req)))
    } catch (error) {
      if (error instanceof AppError && error.status === 401) {
        res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions)
      }
      throw error
    }
  })

  router.post('/logout', async (req, res) => {
    await security.logout(readCookie(req.headers.cookie, REFRESH_COOKIE_NAME), requestContext(req))
    res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions)
    res.status(204).end()
  })

  // Under /api/auth and not /api/profile: the refresh cookie is sent only here, and it says which session to keep.
  router.post('/password', requireAuth, rateLimiters.account, async (req, res) => {
    if (!req.auth) {
      throw unauthorizedError()
    }
    const input = parseInput(passwordChangeSchema, req.body)
    const token = readCookie(req.headers.cookie, REFRESH_COOKIE_NAME)
    await security.changePassword(req.auth.userId, input, token, requestContext(req))
    res.status(204).end()
  })

  router.get('/me', requireAuth, async (req, res) => {
    if (!req.auth) {
      throw unauthorizedError()
    }
    res.json(await security.getCurrentUser(req.auth.userId))
  })

  return router
}
