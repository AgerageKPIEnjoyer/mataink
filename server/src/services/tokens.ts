import { createHash, randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { USER_ROLES } from '@mataink/shared'
import type { UserRole } from '@mataink/shared'
import type { AuthConfig } from '../config/auth.js'

const JWT_ALGORITHM = 'HS256'

/** Identity taken from a verified access token. */
export interface AuthContext {
  userId: number
  role: UserRole
}

export function createAccessTokenService(config: Pick<AuthConfig, 'jwtSecret' | 'accessTokenTtlSeconds'>) {
  return {
    sign({ userId, role }: AuthContext): string {
      return jwt.sign({ role }, config.jwtSecret, {
        algorithm: JWT_ALGORITHM,
        expiresIn: config.accessTokenTtlSeconds,
        subject: String(userId),
      })
    },

    /** Returns null for a missing, forged, expired or malformed token. */
    verify(token: string): AuthContext | null {
      try {
        // The algorithm is pinned, so a token cannot choose how it is verified.
        const payload = jwt.verify(token, config.jwtSecret, { algorithms: [JWT_ALGORITHM] })
        if (typeof payload === 'string' || payload.exp === undefined) {
          return null
        }
        const userId = Number(payload.sub)
        const role = USER_ROLES.find((candidate) => candidate === payload.role)
        return Number.isInteger(userId) && userId > 0 && role ? { userId, role } : null
      } catch {
        return null
      }
    },
  }
}

export type AccessTokenService = ReturnType<typeof createAccessTokenService>

export const generateRefreshToken = (): string => randomBytes(32).toString('base64url')

// The token is long and random, so a fast hash is enough. Only the hash is stored.
export const hashRefreshToken = (token: string): string => createHash('sha256').update(token).digest('hex')
