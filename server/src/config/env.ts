import { loadAuthConfig } from './auth.js'
import type { AuthConfig } from './auth.js'
import { loadMailConfig } from './mail.js'
import type { MailConfig } from './mail.js'
import { loadPaymentConfig } from './payment.js'
import type { PaymentConfig } from './payment.js'

/** Value of the Express "trust proxy" setting. */
export type TrustProxySetting = false | number | string

export interface AppConfig {
  port: number
  /** Whether the refresh cookie is marked Secure (sent over HTTPS only). */
  cookieSecure: boolean
  databaseUrl: string
  /** Connections in the database pool. Each one holds about 68 MB of dictionary memory in PostgreSQL. */
  dbPoolMax: number
  trustProxy: TrustProxySetting
  logDir: string
  /** How often approved episodes whose publication date has come are marked as published. */
  publishJobIntervalSeconds: number
  auth: AuthConfig
  payment: PaymentConfig
  /** Null: no e-mail is sent. */
  mail: MailConfig | null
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

/** Empty: Secure in production only. "false" is for a demo served over plain HTTP. */
function parseCookieSecure(value: string | undefined, isProduction: boolean): boolean {
  const text = value?.trim()
  if (!text) {
    return isProduction
  }
  if (text !== 'true' && text !== 'false') {
    throw new Error('COOKIE_SECURE must be "true", "false" or empty')
  }
  return text === 'true'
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
  const dbPoolMax = Number(env.PG_POOL_MAX?.trim() || 5)
  if (!Number.isInteger(dbPoolMax) || dbPoolMax < 1 || dbPoolMax > 50) {
    throw new Error('PG_POOL_MAX must be an integer between 1 and 50')
  }
  const publishJobIntervalSeconds = Number(env.PUBLISH_JOB_INTERVAL_SECONDS?.trim() || 60)
  if (!Number.isInteger(publishJobIntervalSeconds) || publishJobIntervalSeconds < 1 || publishJobIntervalSeconds > 3600) {
    throw new Error('PUBLISH_JOB_INTERVAL_SECONDS must be an integer between 1 and 3600')
  }
  return {
    port,
    publishJobIntervalSeconds,
    cookieSecure: parseCookieSecure(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
    databaseUrl,
    dbPoolMax,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    logDir: env.LOG_DIR?.trim() || 'logs',
    auth: loadAuthConfig(env),
    payment: loadPaymentConfig(env, port),
    mail: loadMailConfig(env),
  }
}
