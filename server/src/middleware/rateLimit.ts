// Request limits (ТЗ 4.2.2-02), per IP address or per signed-in user. Counters are kept in memory.
import type { RequestHandler } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { rateLimitedError } from '../errors.js'
import type { Logger } from '../logger.js'

export interface RateLimitRule {
  windowMs: number
  limit: number
}

export interface RateLimitSettings {
  login: RateLimitRule
  register: RateLimitRule
  refresh: RateLimitRule
  /** Public GET endpoints: catalog, search, comic page, reading; also the history and payment status. */
  read: RateLimitRule
  /** Counting episode views; stricter, because guests can call it without logging in. */
  view: RateLimitRule
  topUp: RateLimitRule
  purchase: RateLimitRule
  sandbox: RateLimitRule
  webhook: RateLimitRule
  /** Author uploads. A 200-page episode of loose images is 200 requests, so this is generous. */
  upload: RateLimitRule
  /** Other writes of authors and moderators, and the avatar. */
  write: RateLimitRule
  /** Nickname, e-mail and password changes; the last two ask for the current password. */
  account: RateLimitRule
}

const MINUTE = 60_000

export const DEFAULT_RATE_LIMITS: RateLimitSettings = {
  login: { windowMs: 15 * MINUTE, limit: 20 },
  register: { windowMs: 60 * MINUTE, limit: 10 },
  // Generous: every page load of a visitor tries to restore the session.
  refresh: { windowMs: 15 * MINUTE, limit: 100 },
  read: { windowMs: MINUTE, limit: 300 },
  view: { windowMs: MINUTE, limit: 30 },
  topUp: { windowMs: 60 * MINUTE, limit: 10 },
  purchase: { windowMs: MINUTE, limit: 30 },
  sandbox: { windowMs: MINUTE, limit: 30 },
  webhook: { windowMs: MINUTE, limit: 600 },
  upload: { windowMs: 10 * MINUTE, limit: 600 },
  write: { windowMs: MINUTE, limit: 60 },
  account: { windowMs: 15 * MINUTE, limit: 20 },
}

declare module 'express-serve-static-core' {
  interface Request {
    /**
     * Set when a signed-in user's request was counted by a limiter and let through. Only then is a large body of a
     * refused request read to its end (see refusal.ts): the limit is what bounds how often one user can ask for that.
     */
    withinUserLimit?: boolean
  }
}

export function createRateLimiters(
  settings: RateLimitSettings,
  logger: Logger,
): Record<keyof RateLimitSettings, RequestHandler> {
  // A limiter placed after requireAuth counts per user; without a user it counts per IP address.
  const create = (name: keyof RateLimitSettings): RequestHandler => {
    const limiter = rateLimit({
      windowMs: settings[name].windowMs,
      limit: settings[name].limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => (req.auth ? `user:${req.auth.userId}` : ipKeyGenerator(req.ip ?? '')),
      handler: (req, _res, next) => {
        logger.warn('rate_limited', { limiter: name, ip: req.ip })
        next(rateLimitedError())
      },
    })
    return (req, res, next) =>
      limiter(req, res, (error?: unknown) => {
        if (error === undefined && req.auth) {
          req.withinUserLimit = true
        }
        next(error)
      })
  }

  return {
    login: create('login'),
    register: create('register'),
    refresh: create('refresh'),
    read: create('read'),
    view: create('view'),
    topUp: create('topUp'),
    purchase: create('purchase'),
    sandbox: create('sandbox'),
    webhook: create('webhook'),
    upload: create('upload'),
    write: create('write'),
    account: create('account'),
  }
}
