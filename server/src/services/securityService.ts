// Registration, login, sessions and the author profile (ТЗ 4.1.2, 4.2.2). Profile settings: see securityProfile.ts.
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcrypt'
import pg from 'pg'
import { isPasswordWithinMaxLength, parseSocialLinks } from '@mataink/shared'
import type {
  ActivateAuthorResponse,
  AuthorProfileChanges,
  AuthResponse,
  OwnProfileDto,
  UserDto,
  UserRole,
} from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import {
  emailTakenError,
  authorRequiredError,
  forbiddenError,
  invalidCredentialsError,
  loginLockedError,
  nicknameUnavailableError,
  unauthorizedError,
} from '../errors.js'
import type { Logger } from '../logger.js'
import { FOREIGN_KEY_VIOLATION } from '../repositories/userRepository.js'
import type { AuthorProfileRow, UserRecord, UserRepository } from '../repositories/userRepository.js'
import { createLoginAttemptTracker } from './loginAttemptTracker.js'
import { nicknameCandidates } from './nickname.js'
import { BCRYPT_COST, LOCK_SECONDS, MAX_LOGIN_ATTEMPTS } from './passwordPolicy.js'
import { createProfileActions } from './securityProfile.js'
import type { StorageService } from './storageService.js'
import { generateRefreshToken, hashRefreshToken } from './tokens.js'
import type { AccessTokenService } from './tokens.js'

export { BCRYPT_COST, LOCK_SECONDS, MAX_LOGIN_ATTEMPTS }
const DEVICE_INFO_MAX_LENGTH = 200

export interface RequestContext {
  ip: string | undefined
  userAgent: string | undefined
}

/** A new session: the response body and the refresh token that goes into the cookie. */
export interface Session {
  response: AuthResponse
  refreshToken: string
}

export interface SecurityServiceDependencies {
  users: UserRepository
  runInTransaction: TransactionRunner
  accessTokens: AccessTokenService
  refreshTokenTtlSeconds: number
  logger: Logger
  storage: StorageService
  /** The keys among these that no row refers to any more (the avatar that was replaced). */
  findUnreferencedKeys: (keys: string[]) => Promise<string[]>
}

function toOwnProfile(profile: AuthorProfileRow | null): OwnProfileDto {
  if (!profile) {
    throw authorRequiredError()
  }
  return { bio: profile.bio ?? '', socialLinks: parseSocialLinks(profile.socialLinks) }
}

export function createSecurityService(deps: SecurityServiceDependencies) {
  const { users, runInTransaction, accessTokens, refreshTokenTtlSeconds, logger, storage } = deps
  const unknownEmailAttempts = createLoginAttemptTracker({
    maxAttempts: MAX_LOGIN_ATTEMPTS,
    lockSeconds: LOCK_SECONDS,
  })
  // Compared against when there is no real hash to check, so every login path takes a similar time.
  const dummyHash = bcrypt.hash(randomUUID(), BCRYPT_COST)

  /** The avatar column holds an object key; the client gets a temporary link to it. */
  const toUserDto = async (user: UserRecord): Promise<UserDto> => ({
    id: user.id,
    nickname: user.nickname,
    email: user.email,
    role: user.role,
    avatarUrl: await storage.resolveMediaUrl(user.avatarUrl),
    balance: user.balance,
    isAuthor: user.isAuthor,
    memberSince: user.createdAt.toISOString(),
  })

  async function getCurrentUser(userId: number): Promise<UserDto> {
    const user = await users.findById(userId)
    if (!user) {
      throw unauthorizedError()
    }
    return toUserDto(user)
  }

  const newRefreshTokenRow = (userId: number, token: string, context: RequestContext) => ({
    userId,
    tokenHash: hashRefreshToken(token),
    deviceInfo: context.userAgent?.slice(0, DEVICE_INFO_MAX_LENGTH) ?? null,
    ttlSeconds: refreshTokenTtlSeconds,
  })

  const toSession = async (user: UserRecord, refreshToken: string): Promise<Session> => ({
    response: {
      accessToken: accessTokens.sign({ userId: user.id, role: user.role }),
      user: await toUserDto(user),
    },
    refreshToken,
  })

  async function startSession(userId: number, context: RequestContext): Promise<Session> {
    const user = await users.findById(userId)
    if (!user) {
      throw unauthorizedError()
    }
    const refreshToken = generateRefreshToken()
    await users.insertRefreshToken(newRefreshTokenRow(userId, refreshToken, context))
    return toSession(user, refreshToken)
  }

  async function createReader(email: string, passwordHash: string, context: RequestContext): Promise<number> {
    const localPart = email.slice(0, email.lastIndexOf('@'))
    const storedEmail = email.toLowerCase()
    // The unique indexes decide, so parallel registrations cannot create duplicates.
    for (const nickname of nicknameCandidates(localPart)) {
      const result = await users.insertReader(storedEmail, passwordHash, nickname)
      if (result.ok) {
        return result.userId
      }
      if (result.conflict === 'email') {
        logger.info('register_email_taken', { ip: context.ip })
        throw emailTakenError()
      }
    }
    logger.error('register_nickname_unavailable', { ip: context.ip })
    throw nicknameUnavailableError()
  }

  return {
    // Nickname, e-mail, password and avatar: see securityProfile.ts.
    ...createProfileActions({
      users,
      runInTransaction,
      logger,
      storage,
      findUnreferencedKeys: deps.findUnreferencedKeys,
      getCurrentUser,
    }),

    /** The e-mail and password must already be validated by registerSchema. */
    async register(email: string, password: string, context: RequestContext): Promise<Session> {
      const passwordHash = await bcrypt.hash(password, BCRYPT_COST)
      const userId = await createReader(email, passwordHash, context)
      logger.info('register_success', { userId, ip: context.ip })
      return startSession(userId, context)
    },

    async login(email: string, password: string, context: RequestContext): Promise<Session> {
      const credentials = await users.findCredentialsByEmail(email)
      const attempt = credentials
        ? await users.reserveLoginAttempt(credentials.id, MAX_LOGIN_ATTEMPTS, LOCK_SECONDS)
        : unknownEmailAttempts.reserve(email.toLowerCase())

      const hash = credentials && attempt ? credentials.passwordHash : await dummyHash
      const hashMatches = await bcrypt.compare(password, hash)
      // bcrypt would accept a longer password that starts with the right 72 bytes.
      const passwordIsValid = hashMatches && isPasswordWithinMaxLength(password)
      const userId = credentials?.id

      if (!attempt) {
        logger.warn('login_rejected_locked', { userId, ip: context.ip })
        throw loginLockedError()
      }
      if (!credentials || !passwordIsValid) {
        logger.info('login_failure', { userId, ip: context.ip })
        if (attempt.lockedNow) {
          logger.warn('login_locked', { userId, ip: context.ip })
          throw loginLockedError()
        }
        throw invalidCredentialsError()
      }

      await users.resetLoginAttempts(credentials.id)
      logger.info('login_success', { userId, ip: context.ip })
      return startSession(credentials.id, context)
    },

    /** Replaces a refresh token. Using a revoked one is treated as theft: all sessions of that user are ended. */
    async refresh(refreshToken: string | undefined, context: RequestContext): Promise<Session> {
      if (!refreshToken) {
        throw unauthorizedError()
      }
      const tokenHash = hashRefreshToken(refreshToken)

      // The failure cases return instead of throwing, so that the revocation after a reuse is committed.
      const outcome = await runInTransaction(async (tx) => {
        const userId = await users.consumeRefreshToken(tokenHash, tx)
        if (userId === null) {
          const known = await users.findRefreshToken(tokenHash, tx)
          if (known?.revoked) {
            await users.revokeAllRefreshTokens(known.userId, tx)
            return { kind: 'reused' as const, userId: known.userId }
          }
          return { kind: 'invalid' as const }
        }
        const user = await users.findById(userId, tx)
        if (!user) {
          return { kind: 'invalid' as const }
        }
        const nextToken = generateRefreshToken()
        await users.insertRefreshToken(newRefreshTokenRow(userId, nextToken, context), tx)
        return { kind: 'rotated' as const, user, nextToken }
      })

      if (outcome.kind === 'rotated') {
        return toSession(outcome.user, outcome.nextToken)
      }
      if (outcome.kind === 'reused') {
        logger.warn('refresh_token_reuse', { userId: outcome.userId, ip: context.ip })
      }
      throw unauthorizedError()
    },

    /** Safe to call with a missing or already invalid token. */
    async logout(refreshToken: string | undefined, context: RequestContext): Promise<void> {
      if (!refreshToken) {
        return
      }
      const userId = await users.consumeRefreshToken(hashRefreshToken(refreshToken))
      if (userId !== null) {
        logger.info('logout', { userId, ip: context.ip })
      }
    },

    /**
     * «Стати автором» (ТЗ 4.1.2-11): instant, without approval, and not reversible. A repeated call changes nothing.
     * The role is read from the token only to answer a moderator quickly; the database refuses an author profile for
     * a moderator on its own (composite key).
     */
    async activateAuthor(userId: number, role: UserRole): Promise<ActivateAuthorResponse> {
      if (role !== 'reader') {
        throw forbiddenError()
      }
      try {
        const created = await users.insertAuthorProfile(userId)
        if (created) {
          logger.info('author_activated', { userId })
        }
        return { isAuthor: true, created }
      } catch (error) {
        if (error instanceof pg.DatabaseError && error.code === FOREIGN_KEY_VIOLATION) {
          throw forbiddenError()
        }
        throw error
      }
    },

    isAuthor(userId: number): Promise<boolean> {
      return users.isAuthor(userId)
    },

    async getAuthorProfile(userId: number): Promise<OwnProfileDto> {
      return toOwnProfile(await users.findAuthorProfile(userId))
    },

    /** What readers see under «Про автора». It is not moderated and shows at once. */
    async updateAuthorProfile(userId: number, { bio, socialLinks }: AuthorProfileChanges): Promise<OwnProfileDto> {
      const updated = await users.updateAuthorProfile(userId, {
        bio: bio === undefined ? undefined : bio || null,
        socialLinks: socialLinks === undefined ? undefined : socialLinks.join('\n') || null,
      })
      return toOwnProfile(updated)
    },

    getCurrentUser,
  }
}

export type SecurityService = ReturnType<typeof createSecurityService>
