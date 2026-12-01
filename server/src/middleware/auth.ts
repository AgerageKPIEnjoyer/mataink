// Access control. Use requireAuth first, then requireRole where only some roles are allowed.
import type { RequestHandler } from 'express'
import type { UserRole } from '@mataink/shared'
import { forbiddenError, unauthorizedError } from '../errors.js'
import type { AccessTokenService, AuthContext } from '../services/tokens.js'

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth. */
    auth?: AuthContext
  }
}

export function createRequireAuth(accessTokens: AccessTokenService): RequestHandler {
  return (req, _res, next) => {
    const [scheme, token] = req.headers.authorization?.split(' ') ?? []
    const auth = scheme === 'Bearer' && token ? accessTokens.verify(token) : null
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
