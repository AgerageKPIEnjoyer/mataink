// Test data builders. Tests create exactly the rows they need; nothing depends on db/init/99_dev_seed.sql.
import type pg from 'pg'
import type { UserRole } from '@mataink/shared'
import { createAccessTokenService } from '../src/services/tokens.js'
import { authConfig } from './testApp.js'

const accessTokens = createAccessTokenService(authConfig)

// Genre ids 1..8 come from db/init/02_reference_data.sql.
export const GENRE = {
  action: 1,
  superheroes: 2,
  fantasy: 3,
  adventure: 4,
  noir: 5,
  mystery: 6,
  scifi: 7,
  romance: 8,
} as const

export interface NewComic {
  ownerId: number
  title?: string
  synopsis?: string
  status?: 'draft' | 'published'
  isHidden?: boolean
  genres?: number[]
  credits?: { name: string; role?: string }[]
  coverKey?: string | null
  createdAt?: string
}

export interface NewEpisode {
  comicId: number
  number: number
  title?: string
  price?: number | null
  status?: 'draft' | 'on_moderation' | 'approved' | 'published' | 'returned' | 'rejected'
  publishAt?: string | null
  isHidden?: boolean
  views?: number
  pages?: number
  previewKey?: string | null
  createdAt?: string
}

export function createFixtures(pool: pg.Pool) {
  let counter = 0
  const next = () => (counter += 1)

  const fixtures = {
    /** Removes everything the tests created. The moderator from 03_moderator.sql stays. */
    async reset(): Promise<void> {
      // Operations refer to users and episodes without cascading, so they go first.
      await pool.query('DELETE FROM fin_transaction')
      await pool.query('DELETE FROM notification')
      // The three packages of 02_reference_data.sql stay.
      await pool.query('DELETE FROM coin_package WHERE id > 3')
      // The audit trail is append-only by trigger; the test database is the one place where it may be emptied.
      const client = await pool.connect()
      try {
        await client.query('ALTER TABLE moderation_audit DISABLE TRIGGER moderation_audit_no_update_delete')
        try {
          await client.query('DELETE FROM moderation_audit')
        } finally {
          await client.query('ALTER TABLE moderation_audit ENABLE TRIGGER moderation_audit_no_update_delete')
        }
      } finally {
        client.release()
      }
      await pool.query('DELETE FROM comic')
      await pool.query("DELETE FROM users WHERE role = 'reader'")
      await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL')
    },

    async createUser(role: UserRole = 'reader'): Promise<number> {
      const n = next()
      const result = await pool.query<{ id: number }>(
        `INSERT INTO users (email, password_hash, nickname, role)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [`fixture${n}@example.com`, '$2b$12$'.padEnd(60, 'x'), `fixture${n}`, role],
      )
      return result.rows[0]!.id
    },

    async createAuthor(profile: { bio?: string; socialLinks?: string } = {}): Promise<number> {
      const userId = await fixtures.createUser()
      await pool.query('INSERT INTO author_profile (user_id, bio, social_links) VALUES ($1, $2, $3)', [
        userId,
        profile.bio ?? null,
        profile.socialLinks ?? null,
      ])
      return userId
    },

    async createComic(comic: NewComic): Promise<number> {
      const n = next()
      const result = await pool.query<{ id: number }>(
        `INSERT INTO comic (owner_id, title, synopsis, status, is_hidden, cover_url, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now())) RETURNING id`,
        [
          comic.ownerId,
          comic.title ?? `Comic ${n}`,
          comic.synopsis ?? '',
          comic.status ?? 'published',
          comic.isHidden ?? false,
          comic.coverKey === undefined ? `covers/comic-${n}` : comic.coverKey,
          comic.createdAt ?? null,
        ],
      )
      const id = result.rows[0]!.id
      for (const genreId of comic.genres ?? [GENRE.action]) {
        await pool.query('INSERT INTO comic_genre (comic_id, genre_id) VALUES ($1, $2)', [id, genreId])
      }
      for (const credit of comic.credits ?? []) {
        await pool.query('INSERT INTO comic_credit (comic_id, person_name, credit_role) VALUES ($1, $2, $3)', [
          id,
          credit.name,
          credit.role ?? 'Художник',
        ])
      }
      return id
    },

    async createEpisode(episode: NewEpisode): Promise<number> {
      const price = episode.price ?? null
      const result = await pool.query<{ id: number }>(
        `INSERT INTO episode (comic_id, number, title, access_type, price, status, publish_at, is_hidden, views_count,
                              preview_url, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, now())) RETURNING id`,
        [
          episode.comicId,
          episode.number,
          episode.title ?? `Episode ${episode.number}`,
          price === null ? 'free' : 'paid',
          price,
          episode.status ?? 'published',
          episode.publishAt ?? null,
          episode.isHidden ?? false,
          episode.views ?? 0,
          episode.previewKey === undefined ? `previews/${episode.comicId}/${episode.number}` : episode.previewKey,
          episode.createdAt ?? null,
        ],
      )
      const id = result.rows[0]!.id
      for (let page = 1; page <= (episode.pages ?? 3); page += 1) {
        await pool.query('INSERT INTO episode_page (episode_id, page_number, storage_key) VALUES ($1, $2, $3)', [
          id,
          page,
          `pages/${id}/${page}`,
        ])
      }
      return id
    },

    async purchase(userId: number, episodeId: number): Promise<void> {
      await pool.query(
        `INSERT INTO reader_episode (user_id, episode_id, purchased_at, price_paid)
         VALUES ($1, $2, now(), 10)
         ON CONFLICT (user_id, episode_id) DO UPDATE SET purchased_at = now(), price_paid = 10`,
        [userId, episodeId],
      )
    },

    async like(userId: number, episodeId: number): Promise<void> {
      await pool.query(
        `INSERT INTO reader_episode (user_id, episode_id, is_liked) VALUES ($1, $2, true)
         ON CONFLICT (user_id, episode_id) DO UPDATE SET is_liked = true`,
        [userId, episodeId],
      )
    },

    async rate(userId: number, comicId: number, rating: number): Promise<void> {
      await pool.query('INSERT INTO reader_comic (user_id, comic_id, rating) VALUES ($1, $2, $3)', [
        userId,
        comicId,
        rating,
      ])
    },

    async viewsOf(episodeId: number): Promise<number> {
      const result = await pool.query<{ views: number }>('SELECT views_count AS views FROM episode WHERE id = $1', [
        episodeId,
      ])
      return result.rows[0]!.views
    },

    async setBalance(userId: number, coins: number): Promise<void> {
      await pool.query('UPDATE users SET balance = $2 WHERE id = $1', [userId, coins])
    },

    /** A reader with this many coins. */
    async createBuyer(coins: number): Promise<number> {
      const userId = await fixtures.createUser()
      await fixtures.setBalance(userId, coins)
      return userId
    },

    async balanceOf(userId: number): Promise<number> {
      const result = await pool.query<{ balance: number }>('SELECT balance FROM users WHERE id = $1', [userId])
      return result.rows[0]!.balance
    },

    async earnedBy(authorId: number): Promise<number> {
      const result = await pool.query<{ earned: number }>(
        'SELECT earned_coins AS earned FROM author_profile WHERE user_id = $1',
        [authorId],
      )
      return result.rows[0]!.earned
    },

    async packageId(coins: number): Promise<number> {
      const result = await pool.query<{ id: number }>('SELECT id FROM coin_package WHERE coins = $1 ORDER BY id', [coins])
      return result.rows[0]!.id
    },

    async createPackage(coins: number, priceUah: number, isActive = true): Promise<number> {
      const result = await pool.query<{ id: number }>(
        'INSERT INTO coin_package (coins, price_uah, is_active) VALUES ($1, $2, $3) RETURNING id',
        [coins, priceUah, isActive],
      )
      return result.rows[0]!.id
    },

    /** A top-up waiting for the gateway, as the API would have created it. */
    async createPendingTopUp(userId: number, coins = 500): Promise<{ id: number; providerPaymentId: string }> {
      const providerPaymentId = `sbx_fixture_${next()}`
      const result = await pool.query<{ id: number }>(
        `INSERT INTO fin_transaction (user_id, type, coins, amount_uah, package_id, status, provider_payment_id)
         SELECT $1, 'top_up', coins, price_uah, id, 'pending', $3 FROM coin_package WHERE coins = $2 ORDER BY id LIMIT 1
         RETURNING id::int AS id`,
        [userId, coins, providerPaymentId],
      )
      return { id: result.rows[0]!.id, providerPaymentId }
    },

    /** The ledger of a user, oldest first. */
    async operationsOf(userId: number) {
      const result = await pool.query<{
        type: string
        status: string
        coins: number
        amountUah: number | null
        packageId: number | null
        episodeId: number | null
        providerPaymentId: string | null
      }>(
        `SELECT type, status, coins, amount_uah::float8 AS "amountUah", package_id AS "packageId",
                episode_id AS "episodeId", provider_payment_id AS "providerPaymentId"
           FROM fin_transaction WHERE user_id = $1 ORDER BY id`,
        [userId],
      )
      return result.rows
    },

    async notificationsOf(userId: number) {
      const result = await pool.query<{ type: string; message: string; isRead: boolean }>(
        'SELECT type, message, is_read AS "isRead" FROM notification WHERE user_id = $1 ORDER BY id',
        [userId],
      )
      return result.rows
    },

    /** What reader_episode says about a user and an episode; null without a row. */
    async accessOf(userId: number, episodeId: number) {
      const result = await pool.query<{ purchased: boolean; pricePaid: number | null; liked: boolean; viewed: boolean }>(
        `SELECT purchased_at IS NOT NULL AS purchased, price_paid AS "pricePaid", is_liked AS liked,
                last_viewed_at IS NOT NULL AS viewed
           FROM reader_episode WHERE user_id = $1 AND episode_id = $2`,
        [userId, episodeId],
      )
      return result.rows[0] ?? null
    },

    async moderatorId(): Promise<number> {
      const result = await pool.query<{ id: number }>("SELECT id FROM users WHERE role = 'moderator'")
      return result.rows[0]!.id
    },

    /** Authorization header value for a user. */
    bearer(userId: number, role: UserRole = 'reader'): string {
      return `Bearer ${accessTokens.sign({ userId, role })}`
    },
  }
  return fixtures
}

export type Fixtures = ReturnType<typeof createFixtures>
