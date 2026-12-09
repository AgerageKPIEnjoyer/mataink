// All SQL for users, their refresh tokens, notifications and author profiles.
import pg from 'pg'
import type { NotificationType, UserRole } from '@mataink/shared'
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
  createdAt: Date
}

export interface ProfileColumns {
  nickname?: string
  email?: string
}

export type UpdateProfileResult = { ok: true } | { ok: false; conflict: 'email' | 'nickname' }

export interface AuthorProfileRow {
  bio: string | null
  socialLinks: string | null
}

export interface NotificationRow {
  id: number
  type: NotificationType
  message: string
  isRead: boolean
  createdAt: Date
}

/** The types of notification that are also sent by e-mail: all of them (ТЗ 4.1.5). */
export type EmailType = NotificationType

export interface EmailClaim {
  id: number
  userId: number
  type: EmailType
  message: string
  createdAt: Date
  /** The owner's current address. */
  email: string
  /** `emailed_at` as text: a JavaScript date would lose the microseconds and never match it again. */
  claimedAt: string
}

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

/** Which of the two unique columns of `users` a failed write collided with; null for any other error. */
function uniqueConflict(error: unknown): 'email' | 'nickname' | null {
  if (!(error instanceof pg.DatabaseError) || error.code !== UNIQUE_VIOLATION) return null
  if (error.constraint === EMAIL_UNIQUE_INDEX) return 'email'
  return error.constraint === NICKNAME_UNIQUE_INDEX ? 'nickname' : null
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
        const conflict = uniqueConflict(error)
        if (conflict) {
          return { ok: false, conflict }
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
                u.created_at AS "createdAt",
                EXISTS (SELECT 1 FROM author_profile a WHERE a.user_id = u.id) AS "isAuthor"
           FROM users u
          WHERE u.id = $1`,
        [userId],
      )
      return result.rows[0] ?? null
    },

    async findPasswordHash(userId: number): Promise<string | null> {
      const result = await db.query<{ passwordHash: string }>(
        'SELECT password_hash AS "passwordHash" FROM users WHERE id = $1',
        [userId],
      )
      return result.rows[0]?.passwordHash ?? null
    },

    /** One statement for both columns, so a taken value changes nothing. An undefined value stays as it is. */
    async updateProfile(userId: number, { nickname, email }: ProfileColumns): Promise<UpdateProfileResult> {
      try {
        await db.query(
          'UPDATE users SET nickname = COALESCE($2, nickname), email = COALESCE($3, email) WHERE id = $1',
          [userId, nickname ?? null, email ?? null],
        )
        return { ok: true }
      } catch (error) {
        const conflict = uniqueConflict(error)
        if (conflict) {
          return { ok: false, conflict }
        }
        throw error
      }
    },

    /**
     * Sets or empties the avatar key and returns the key it replaced. The row is locked while the old value is read,
     * so of two parallel uploads each learns about a different old object.
     */
    async replaceAvatar(userId: number, key: string | null): Promise<string | null> {
      const result = await db.query<{ previousKey: string | null }>(
        `UPDATE users u
            SET avatar_url = $2
           FROM (SELECT id, avatar_url FROM users WHERE id = $1 FOR UPDATE) previous
          WHERE u.id = previous.id
          RETURNING previous.avatar_url AS "previousKey"`,
        [userId, key],
      )
      return result.rows[0]?.previousKey ?? null
    },

    async updatePasswordHash(userId: number, passwordHash: string, tx: Queryable = db): Promise<void> {
      await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash])
    },

    /**
     * Ends the other sessions of a user; `keepTokenHash` is the current one, null ends all. The rows are DELETED, not
     * marked revoked: a revoked token that comes back counts as stolen and ends every session, so the next refresh of
     * another device would otherwise also end this one. Tokens already used up stay, to keep that detection.
     */
    async deleteOtherRefreshTokens(userId: number, keepTokenHash: string | null, tx: Queryable = db): Promise<void> {
      await tx.query(
        'DELETE FROM refresh_token WHERE user_id = $1 AND NOT revoked AND token_hash IS DISTINCT FROM $2',
        [userId, keepTokenHash],
      )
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

    /**
     * `alreadyEmailed` stamps `emailed_at` at once, so the e-mail job never picks the notification up: it is for the
     * ones that are shown in the application only.
     */
    async insertNotification(
      userId: number,
      type: NotificationType,
      message: string,
      tx: Queryable = db,
      options: { alreadyEmailed?: boolean } = {},
    ): Promise<void> {
      await tx.query(
        'INSERT INTO notification (user_id, type, message, emailed_at) VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END)',
        [userId, type, message, options.alreadyEmailed === true],
      )
    },

    /**
     * One 'new_episode' notification for every reader who keeps the comic of this episode in their library. Not for
     * the comic's own author, and for nobody when the comic or the episode is not shown.
     */
    async notifyLibraryReaders(episodeId: number, message: string, tx: Queryable = db): Promise<void> {
      await tx.query(
        `INSERT INTO notification (user_id, type, message)
         SELECT rc.user_id, 'new_episode', $2::text
           FROM episode e
           JOIN comic c ON c.id = e.comic_id
           JOIN reader_comic rc ON rc.comic_id = c.id AND rc.in_library
          WHERE e.id = $1 AND rc.user_id <> c.owner_id
            AND c.status = 'published' AND NOT c.is_hidden AND NOT e.is_hidden`,
        [episodeId, message],
      )
    },

    /** Newest first; the id decides between rows of the same moment. */
    async listNotifications(userId: number, limit: number, offset: number): Promise<NotificationRow[]> {
      const result = await db.query<NotificationRow>(
        `SELECT id, type, message, is_read AS "isRead", created_at AS "createdAt"
           FROM notification
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      )
      return result.rows
    },

    async countNotifications(userId: number): Promise<{ total: number; unread: number }> {
      const result = await db.query<{ total: number; unread: number }>(
        `SELECT count(*)::int AS total, (count(*) FILTER (WHERE NOT is_read))::int AS unread
           FROM notification
          WHERE user_id = $1`,
        [userId],
      )
      return result.rows[0]!
    },

    /** Asked often by every open page, so it reads only the unread rows (index on user_id, is_read). */
    async countUnreadNotifications(userId: number): Promise<number> {
      const result = await db.query<{ unread: number }>(
        'SELECT count(*)::int AS unread FROM notification WHERE user_id = $1 AND NOT is_read',
        [userId],
      )
      return result.rows[0]!.unread
    },

    /** False when the user has no such notification. Marking a read one again is fine. */
    async markNotificationRead(userId: number, notificationId: number): Promise<boolean> {
      const result = await db.query('UPDATE notification SET is_read = true WHERE id = $2 AND user_id = $1', [
        userId,
        notificationId,
      ])
      return result.rowCount === 1
    },

    async markAllNotificationsRead(userId: number): Promise<void> {
      await db.query('UPDATE notification SET is_read = true WHERE user_id = $1 AND NOT is_read', [userId])
    },

    /**
     * Takes the oldest notification that still has to be e-mailed and marks it as sent, in one statement. Two senders
     * never get the same row. Null when nothing is due.
     */
    async claimNotificationForEmail(skipIds: number[], maxAgeHours: number): Promise<EmailClaim | null> {
      const result = await db.query<EmailClaim>(
        `UPDATE notification n
            SET emailed_at = now()
           FROM users u
          WHERE u.id = n.user_id
            AND n.id = (SELECT id
                          FROM notification
                         WHERE emailed_at IS NULL
                           AND type IN ('moderation', 'payment', 'new_episode')
                           AND created_at > now() - make_interval(hours => $2)
                           AND id <> ALL($1::int[])
                         ORDER BY created_at, id
                         LIMIT 1
                           FOR UPDATE SKIP LOCKED)
         RETURNING n.id, n.user_id AS "userId", n.type, n.message, n.created_at AS "createdAt", u.email,
                   n.emailed_at::text AS "claimedAt"`,
        [skipIds, maxAgeHours],
      )
      return result.rows[0] ?? null
    },

    /** Undoes a claim after a failed send; only if the row still carries that very claim. */
    async releaseEmailClaim(notificationId: number, claimedAt: string): Promise<boolean> {
      const result = await db.query(
        'UPDATE notification SET emailed_at = NULL WHERE id = $1 AND emailed_at = $2::timestamptz',
        [notificationId, claimedAt],
      )
      return result.rowCount === 1
    },
  }
}

export type UserRepository = ReturnType<typeof createUserRepository>
