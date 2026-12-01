import { loadAuthConfig } from './auth.js'
import type { AuthConfig } from './auth.js'

/** Value of the Express "trust proxy" setting. */
export type TrustProxySetting = false | number | string

export interface AppConfig {
  port: number
  isProduction: boolean
  databaseUrl: string
  trustProxy: TrustProxySetting
  logDir: string
  auth: AuthConfig
}

/**
 * Empty or "false": no proxy. A number: how many reverse proxies are in front of the API (1 behind nginx).
 * Any other text is passed to Express as a list of trusted addresses ("loopback", "uniquelocal", CIDR ranges).
 * "true" is rejected: it would let any client choose its own IP address and bypass the per-IP rate limits.
 */
export function parseTrustProxy(value: string | undefined): TrustProxySetting {
  const text = value?.trim()
  if (!text || text === 'false') {
    return false
  }
  if (text === 'true') {
    throw new Error('TRUST_PROXY must not be "true"; use the number of proxies or a list of trusted addresses')
  }
  return /^\d+$/.test(text) ? Number(text) : text
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535')
  }
  const databaseUrl = env.DATABASE_URL?.trim()
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required')
  }
  return {
    port,
    isProduction: env.NODE_ENV === 'production',
    databaseUrl,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    logDir: env.LOG_DIR?.trim() || 'logs',
    auth: loadAuthConfig(env),
  }
}
