// Access control. Use requireAuth first, then requireRole where only some roles are allowed.
// optionalAuth is for public pages that look different for a signed-in user.
import type { RequestHandler } from 'express'
import type { UserRole } from '@mataink/shared'
import { forbiddenError, unauthorizedError } from '../errors.js'
import type { AccessTokenService, AuthContext } from '../services/tokens.js'

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth, and by optionalAuth when a valid token was sent. */
    auth?: AuthContext
  }
}

function readBearer(header: string, accessTokens: AccessTokenService): AuthContext | null {
  const [scheme, token] = header.split(' ')
  return scheme === 'Bearer' && token ? accessTokens.verify(token) : null
}

export function createRequireAuth(accessTokens: AccessTokenService): RequestHandler {
  return (req, _res, next) => {
    const auth = req.headers.authorization === undefined ? null : readBearer(req.headers.authorization, accessTokens)
    if (!auth) {
      next(unauthorizedError())
      return
    }
    req.auth = auth
    next()
  }
}

/**
 * No Authorization header: a guest. A valid token: the user. A token that is present but invalid or expired is a 401,
 * so the client refreshes its session instead of silently being treated as a guest.
 */
export function createOptionalAuth(accessTokens: AccessTokenService): RequestHandler {
  return (req, _res, next) => {
    if (req.headers.authorization === undefined) {
      next()
      return
    }
    const auth = readBearer(req.headers.authorization, accessTokens)
    if (!auth) {
      next(unauthorizedError())
      return
    }
    req.auth = auth
    next()
  }
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(unauthorizedError())
    } else if (!roles.includes(req.auth.role)) {
      next(forbiddenError())
    } else {
      next()
    }
  }
}
