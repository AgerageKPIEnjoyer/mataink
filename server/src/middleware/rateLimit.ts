// Per-IP request limits (ТЗ 4.2.2-02). Counters are kept in memory.
import type { RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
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
  /** Public GET endpoints: catalog, search, comic page, reading. */
  read: RateLimitRule
  /** Counting episode views; stricter, because guests can call it without logging in. */
  view: RateLimitRule
}

const MINUTE = 60_000

export const DEFAULT_RATE_LIMITS: RateLimitSettings = {
  login: { windowMs: 15 * MINUTE, limit: 20 },
  register: { windowMs: 60 * MINUTE, limit: 10 },
  // Generous: every page load of a visitor tries to restore the session.
  refresh: { windowMs: 15 * MINUTE, limit: 100 },
  read: { windowMs: MINUTE, limit: 300 },
  view: { windowMs: MINUTE, limit: 30 },
}

export function createRateLimiters(
  settings: RateLimitSettings,
  logger: Logger,
): Record<keyof RateLimitSettings, RequestHandler> {
  const create = (name: string, rule: RateLimitRule): RequestHandler =>
    rateLimit({
      windowMs: rule.windowMs,
      limit: rule.limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, _res, next) => {
        logger.warn('rate_limited', { limiter: name, ip: req.ip })
        next(rateLimitedError())
      },
    })

  return {
    login: create('login', settings.login),
    register: create('register', settings.register),
    refresh: create('refresh', settings.refresh),
    read: create('read', settings.read),
    view: create('view', settings.view),
  }
}
