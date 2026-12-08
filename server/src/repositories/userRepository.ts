// All SQL for users, their refresh tokens, notifications and author profiles.
import pg from 'pg'
import type { UserRole } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'

// Unique index names from db/init/01_schema.sql.
const EMAIL_UNIQUE_INDEX = 'users_email_lower_key'
const NICKNAME_UNIQUE_INDEX = 'users_nickname_lower_key'
const UNIQUE_VIOLATION = '23505'
export const FOREIGN_KEY_VIOLATION = '23503'

export interface UserRecord {
  id: number
  email: string
  nickname: string
  role: UserRole
  avatarUrl: string | null
  balance: number
  isAuthor: boolean
}

export interface AuthorProfileRow {
  bio: string | null
  socialLinks: string | null
}

export type NotificationType = 'moderation' | 'new_episode' | 'payment'

export interface UserCredentials {
  id: number
  passwordHash: string
}

export type InsertReaderResult = { ok: true; userId: number } | { ok: false; conflict: 'email' | 'nickname' }

export interface NewRefreshToken {
  userId: number
  tokenHash: string
  deviceInfo: string | null
  ttlSeconds: number
}

export function createUserRepository(db: Queryable) {
  return {
    /**
     * One standalone INSERT. Do not call it inside a transaction: after a unique violation PostgreSQL aborts
     * the transaction, and the caller could not try another nickname.
     */
    async insertReader(email: string, passwordHash: string, nickname: string): Promise<InsertReaderResult> {
      try {
        // The role is fixed here; balance and the other columns keep their defaults.
        const result = await db.query<{ id: number }>(
          `INSERT INTO users (email, password_hash, nickname, role)
           VALUES ($1, $2, $3, 'reader')
           RETURNING id`,
          [email, passwordHash, nickname],
        )
        return { ok: true, userId: result.rows[0]!.id }
      } catch (error) {
        if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) {
          if (error.constraint === EMAIL_UNIQUE_INDEX) {
            return { ok: false, conflict: 'email' }
          }
          if (error.constraint === NICKNAME_UNIQUE_INDEX) {
            return { ok: false, conflict: 'nickname' }
          }
        }
        throw error
      }
    },

    async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
      const result = await db.query<UserCredentials>(
        `SELECT id, password_hash AS "passwordHash"
           FROM users
          WHERE lower(email) = lower($1)`,
        [email],
      )
      return result.rows[0] ?? null
    },

    async findById(userId: number, tx: Queryable = db): Promise<UserRecord | null> {
      const result = await tx.query<UserRecord>(
        `SELECT u.id, u.email, u.nickname, u.role, u.avatar_url AS "avatarUrl", u.balance,
                EXISTS (SELECT 1 FROM author_profile a WHERE a.user_id = u.id) AS "isAuthor"
           FROM users u
          WHERE u.id = $1`,
        [userId],
      )
      return result.rows[0] ?? null
    },

    /**
     * Counts a login attempt before the password is checked, in one atomic statement, so parallel requests cannot
     * get more than maxAttempts guesses. The attempt that reaches the limit sets the lock. After a lock expires the
     * count starts again. Returns null when the account is locked (nothing is changed then).
     */
    async reserveLoginAttempt(
      userId: number,
      maxAttempts: number,
      lockSeconds: number,
    ): Promise<{ lockedNow: boolean } | null> {
      const result = await db.query<{ lockedNow: boolean }>(
        `UPDATE users
            SET failed_login_count = CASE WHEN locked_until IS NULL THEN failed_login_count + 1 ELSE 1 END,
                locked_until = CASE
                    WHEN (CASE WHEN locked_until IS NULL THEN failed_login_count + 1 ELSE 1 END) >= $2::int
                    THEN now() + make_interval(secs => $3)
                END
          WHERE id = $1 AND (locked_until IS NULL OR locked_until <= now())
          RETURNING locked_until IS NOT NULL AS "lockedNow"`,
        [userId, maxAttempts, lockSeconds],
      )
      return result.rows[0] ?? null
    },

    async resetLoginAttempts(userId: number): Promise<void> {
      await db.query('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1', [userId])
    },

    async insertRefreshToken(token: NewRefreshToken, tx: Queryable = db): Promise<void> {
      await tx.query(
        `INSERT INTO refresh_token (user_id, token_hash, device_info, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
        [token.userId, token.tokenHash, token.deviceInfo, token.ttlSeconds],
      )
    },

    /** Revokes a token that is still valid and returns its owner; null if it was not valid. */
    async consumeRefreshToken(tokenHash: string, tx: Queryable = db): Promise<number | null> {
      const result = await tx.query<{ userId: number }>(
        `UPDATE refresh_token
            SET revoked = true
          WHERE token_hash = $1 AND NOT revoked AND expires_at > now()
          RETURNING user_id AS "userId"`,
        [tokenHash],
      )
      return result.rows[0]?.userId ?? null
    },

    async findRefreshToken(
      tokenHash: string,
      tx: Queryable = db,
    ): Promise<{ userId: number; revoked: boolean } | null> {
      const result = await tx.query<{ userId: number; revoked: boolean }>(
        'SELECT user_id AS "userId", revoked FROM refresh_token WHERE token_hash = $1',
        [tokenHash],
      )
      return result.rows[0] ?? null
    },

    async revokeAllRefreshTokens(userId: number, tx: Queryable = db): Promise<void> {
      await tx.query('UPDATE refresh_token SET revoked = true WHERE user_id = $1 AND NOT revoked', [userId])
    },

    /**
     * Creates the author profile. False when it already existed (nothing changes then). Throws a foreign-key error
     * for a moderator or a missing user: the composite key (user_id, role) allows readers only.
     */
    async insertAuthorProfile(userId: number): Promise<boolean> {
      const result = await db.query(
        'INSERT INTO author_profile (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
        [userId],
      )
      return result.rowCount === 1
    },

    async isAuthor(userId: number): Promise<boolean> {
      const result = await db.query<{ found: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM author_profile WHERE user_id = $1) AS found',
        [userId],
      )
      return result.rows[0]!.found
    },

    async findAuthorProfile(userId: number): Promise<AuthorProfileRow | null> {
      const result = await db.query<AuthorProfileRow>(
        'SELECT bio, social_links AS "socialLinks" FROM author_profile WHERE user_id = $1',
        [userId],
      )
      return result.rows[0] ?? null
    },

    /** An undefined value leaves the column as it is; null empties it. */
    async updateAuthorProfile(userId: number, changes: Partial<AuthorProfileRow>): Promise<AuthorProfileRow | null> {
      const result = await db.query<AuthorProfileRow>(
        `UPDATE author_profile
            SET bio = CASE WHEN $2::boolean THEN $3::text ELSE bio END,
                social_links = CASE WHEN $4::boolean THEN $5::text ELSE social_links END
          WHERE user_id = $1
         RETURNING bio, social_links AS "socialLinks"`,
        [
          userId,
          changes.bio !== undefined,
          changes.bio ?? null,
          changes.socialLinks !== undefined,
          changes.socialLinks ?? null,
        ],
      )
      return result.rows[0] ?? null
    },

    async insertNotification(userId: number, type: NotificationType, message: string, tx: Queryable = db): Promise<void> {
      await tx.query('INSERT INTO notification (user_id, type, message) VALUES ($1, $2, $3)', [userId, type, message])
    },
  }
}

export type UserRepository = ReturnType<typeof createUserRepository>
