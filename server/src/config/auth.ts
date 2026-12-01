// ТЗ 4.2.2-01: these are the maximum lifetimes. Shorter values may be configured.
export const MAX_ACCESS_TOKEN_TTL_SECONDS = 15 * 60
export const MAX_REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60

const JWT_SECRET_MIN_LENGTH = 32
// Marks the example secret from .env.example, which must never be used in production.
const DEV_SECRET_MARKER = 'dev-only'

export interface AuthConfig {
  jwtSecret: string
  accessTokenTtlSeconds: number
  refreshTokenTtlSeconds: number
}

function readTtl(env: NodeJS.ProcessEnv, name: string, max: number): number {
  const raw = env[name]?.trim()
  if (!raw) {
    return max
  }
  const seconds = Number(raw)
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}`)
  }
  return seconds
}

// Error messages name the variable, never its value.
export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const jwtSecret = env.JWT_SECRET?.trim()
  if (!jwtSecret || jwtSecret.length < JWT_SECRET_MIN_LENGTH) {
    throw new Error(`JWT_SECRET is required and must be at least ${JWT_SECRET_MIN_LENGTH} characters long`)
  }
  if (env.NODE_ENV === 'production' && jwtSecret.includes(DEV_SECRET_MARKER)) {
    throw new Error('JWT_SECRET must not be the development example value in production')
  }
  return {
    jwtSecret,
    accessTokenTtlSeconds: readTtl(env, 'ACCESS_TOKEN_TTL_SECONDS', MAX_ACCESS_TOKEN_TTL_SECONDS),
    refreshTokenTtlSeconds: readTtl(env, 'REFRESH_TOKEN_TTL_SECONDS', MAX_REFRESH_TOKEN_TTL_SECONDS),
  }
}
