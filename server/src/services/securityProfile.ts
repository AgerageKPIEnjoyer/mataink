// Profile settings of any signed-in user (ТЗ 4.1.2-04, 4.1.2-05): nickname, e-mail, password and avatar. It is part
// of SecurityService (see securityService.ts).
import bcrypt from 'bcrypt'
import { isPasswordWithinMaxLength, PROFILE_MESSAGES } from '@mataink/shared'
import type { PasswordChangeRequest, ProfileUpdate, UserDto } from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import {
  AppError,
  attemptsLockedError,
  emailTakenError,
  invalidCurrentPasswordError,
  nicknameTakenError,
  unauthorizedError,
  validationError,
} from '../errors.js'
import type { Logger } from '../logger.js'
import type { UserRepository } from '../repositories/userRepository.js'
import { BCRYPT_COST, LOCK_SECONDS, MAX_LOGIN_ATTEMPTS } from './passwordPolicy.js'
import type { RequestContext } from './securityService.js'
import type { StorageService, StoredImage } from './storageService.js'
import { hashRefreshToken } from './tokens.js'

const ABSOLUTE_URL = /^https?:\/\//i

export interface ProfileActionDependencies {
  users: UserRepository
  runInTransaction: TransactionRunner
  logger: Logger
  storage: StorageService
  findUnreferencedKeys: (keys: string[]) => Promise<string[]>
  getCurrentUser: (userId: number) => Promise<UserDto>
}

export function createProfileActions(deps: ProfileActionDependencies) {
  const { users, runInTransaction, logger, storage, findUnreferencedKeys, getCurrentUser } = deps

  /** The counter and the lock of the login, so that a stolen session cannot be used to guess the password. */
  async function verifyCurrentPassword(userId: number, password: string, context: RequestContext): Promise<void> {
    const passwordHash = await users.findPasswordHash(userId)
    if (passwordHash === null) {
      throw unauthorizedError()
    }
    const attempt = await users.reserveLoginAttempt(userId, MAX_LOGIN_ATTEMPTS, LOCK_SECONDS)
    if (!attempt) {
      logger.warn('password_check_rejected_locked', { userId, ip: context.ip })
      throw attemptsLockedError()
    }
    // bcrypt would accept a longer password that starts with the right 72 bytes.
    const matches = (await bcrypt.compare(password, passwordHash)) && isPasswordWithinMaxLength(password)
    if (!matches) {
      logger.info('password_check_failure', { userId, ip: context.ip })
      if (attempt.lockedNow) {
        logger.warn('login_locked', { userId, ip: context.ip })
        throw attemptsLockedError()
      }
      throw invalidCurrentPasswordError()
    }
    await users.resetLoginAttempts(userId)
  }

  /** The replaced avatar, if no row needs it (the demo data shares objects). Best effort. */
  async function removeUnreferenced(key: string | null): Promise<void> {
    if (key === null || ABSOLUTE_URL.test(key)) return
    try {
      await storage.deleteObjects(await findUnreferencedKeys([key]), 'avatar_replaced')
    } catch {
      logger.error('storage_cleanup_failed', { reason: 'avatar_replaced', objects: 1 })
    }
  }

  return {
    /** Values that are already stored change nothing. `update` must be validated by profileUpdateSchema. */
    async updateProfile(userId: number, update: ProfileUpdate, context: RequestContext): Promise<UserDto> {
      const user = await users.findById(userId)
      if (!user) {
        throw unauthorizedError()
      }
      const nickname = update.nickname !== user.nickname ? update.nickname : undefined
      const requested = update.email?.toLowerCase()
      const email = requested !== user.email.toLowerCase() ? requested : undefined

      if (email !== undefined) {
        if (!update.currentPassword) {
          throw validationError({ currentPassword: PROFILE_MESSAGES.currentPasswordRequired })
        }
        // Checked first: only the owner of the account learns whether another one has this address.
        await verifyCurrentPassword(userId, update.currentPassword, context)
      }
      if (nickname !== undefined || email !== undefined) {
        const result = await users.updateProfile(userId, { nickname, email })
        if (!result.ok) {
          throw result.conflict === 'email' ? emailTakenError() : nicknameTakenError()
        }
        logger.info('profile_updated', {
          userId,
          changedNickname: nickname !== undefined,
          changedEmail: email !== undefined,
          ip: context.ip,
        })
      }
      return getCurrentUser(userId)
    },

    /** Ends every other session. `refreshToken` is the current one; without it all sessions are ended. */
    async changePassword(
      userId: number,
      input: PasswordChangeRequest,
      refreshToken: string | undefined,
      context: RequestContext,
    ): Promise<void> {
      await verifyCurrentPassword(userId, input.currentPassword, context)
      const passwordHash = await bcrypt.hash(input.newPassword, BCRYPT_COST)
      await runInTransaction(async (tx) => {
        await users.updatePasswordHash(userId, passwordHash, tx)
        await users.deleteOtherRefreshTokens(userId, refreshToken ? hashRefreshToken(refreshToken) : null, tx)
      })
      logger.info('password_changed', { userId, ip: context.ip })
    },

    /** The file is checked by its content and stored first; the old object goes only after the row has the new one. */
    async setAvatar(userId: number, bytes: Buffer): Promise<UserDto> {
      let stored: StoredImage
      try {
        stored = await storage.uploadImage('avatar', bytes, `avatars/${userId}`)
      } catch (error) {
        if (error instanceof AppError) {
          logger.warn('upload_rejected', { userId, kind: 'avatar', code: error.code, status: error.status })
        }
        throw error
      }
      let previous: string | null
      try {
        previous = await users.replaceAvatar(userId, stored.key)
      } catch (error) {
        await storage.deleteObjects([stored.key], 'avatar_failed')
        throw error
      }
      logger.info('upload_accepted', { userId, kind: 'avatar' })
      await removeUnreferenced(previous)
      return getCurrentUser(userId)
    },

    async removeAvatar(userId: number): Promise<UserDto> {
      const previous = await users.replaceAvatar(userId, null)
      if (previous !== null) {
        logger.info('avatar_removed', { userId })
        await removeUnreferenced(previous)
      }
      return getCurrentUser(userId)
    },
  }
}
