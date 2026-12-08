// All SQL for money: coin packages, balances, financial transactions, purchased access, author earnings and sales.
// Methods that are part of a larger operation take the client of its transaction as the last argument.
import type { SalesRowDto, TransactionStatus, TransactionType } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'

export interface CoinPackageRow {
  id: number
  coins: number
  priceUah: number
}

export interface TopUpRow {
  id: number
  userId: number
  coins: number
  status: TransactionStatus
}

export interface NewTopUp {
  userId: number
  packageId: number
  providerPaymentId: string
}

export interface TransactionRow {
  id: number
  type: TransactionType
  status: TransactionStatus
  createdAt: Date
  coins: number
  amountUah: number | null
  episodeId: number | null
  episodeNumber: number | null
  episodeTitle: string | null
  comicId: number | null
  comicTitle: string | null
}

const PACKAGE_COLUMNS = 'id, coins, price_uah::float8 AS "priceUah"'
// The id column is bigserial, which node-postgres would return as a string.
const TOP_UP_COLUMNS = 'id::int AS id, user_id AS "userId", coins, status'

export function createFinanceRepository(db: Queryable) {
  return {
    async listActivePackages(): Promise<CoinPackageRow[]> {
      const result = await db.query<CoinPackageRow>(
        `SELECT ${PACKAGE_COLUMNS} FROM coin_package WHERE is_active ORDER BY coins, id`,
      )
      return result.rows
    },

    async findActivePackage(packageId: number): Promise<CoinPackageRow | null> {
      const result = await db.query<CoinPackageRow>(
        `SELECT ${PACKAGE_COLUMNS} FROM coin_package WHERE id = $1 AND is_active`,
        [packageId],
      )
      return result.rows[0] ?? null
    },

    /** A pending top-up. Coins and price are copied from the package inside the statement. */
    async insertPendingTopUp(topUp: NewTopUp): Promise<{ id: number; coins: number }> {
      const result = await db.query<{ id: number; coins: number }>(
        `INSERT INTO fin_transaction (user_id, type, coins, amount_uah, package_id, status, provider_payment_id)
         SELECT $1::int, 'top_up', p.coins, p.price_uah, p.id, 'pending', $3
           FROM coin_package p
          WHERE p.id = $2
         RETURNING id::int AS id, coins`,
        [topUp.userId, topUp.packageId, topUp.providerPaymentId],
      )
      return result.rows[0]!
    },

    /** The top-up of a gateway payment, locked until the transaction ends, so one event is applied at a time. */
    async lockTopUpByProviderId(providerPaymentId: string, tx: Queryable): Promise<TopUpRow | null> {
      const result = await tx.query<TopUpRow>(
        `SELECT ${TOP_UP_COLUMNS} FROM fin_transaction
          WHERE provider_payment_id = $1 AND type = 'top_up'
            FOR UPDATE`,
        [providerPaymentId],
      )
      return result.rows[0] ?? null
    },

    async setTransactionStatus(id: number, status: TransactionStatus, tx: Queryable): Promise<void> {
      await tx.query('UPDATE fin_transaction SET status = $2 WHERE id = $1', [id, status])
    },

    async findOwnTopUp(userId: number, id: number): Promise<TopUpRow | null> {
      const result = await db.query<TopUpRow>(
        `SELECT ${TOP_UP_COLUMNS} FROM fin_transaction WHERE id = $2 AND user_id = $1 AND type = 'top_up'`,
        [userId, id],
      )
      return result.rows[0] ?? null
    },

    async findOwnTopUpByProviderId(userId: number, providerPaymentId: string): Promise<TopUpRow | null> {
      const result = await db.query<TopUpRow>(
        `SELECT ${TOP_UP_COLUMNS} FROM fin_transaction
          WHERE provider_payment_id = $2 AND user_id = $1 AND type = 'top_up'`,
        [userId, providerPaymentId],
      )
      return result.rows[0] ?? null
    },

    async creditBalance(userId: number, coins: number, tx: Queryable): Promise<void> {
      await tx.query('UPDATE users SET balance = balance + $2 WHERE id = $1', [userId, coins])
    },

    /**
     * Locks the user's row and returns the balance. NO KEY UPDATE, not UPDATE: it still lets only one purchase or
     * credit of this user run at a time, but does not block inserts that merely reference the user (such as the
     * view counter's new reader_episode row), which could otherwise deadlock with a purchase.
     */
    async lockBalance(userId: number, tx: Queryable): Promise<number | null> {
      const result = await tx.query<{ balance: number }>('SELECT balance FROM users WHERE id = $1 FOR NO KEY UPDATE', [
        userId,
      ])
      return result.rows[0]?.balance ?? null
    },

    /**
     * Marks the episode as bought. The row may already exist (view counter, like). False when it was already
     * bought: the row is then left unchanged.
     */
    async grantAccess(userId: number, episodeId: number, price: number, tx: Queryable): Promise<boolean> {
      const result = await tx.query(
        `INSERT INTO reader_episode (user_id, episode_id, purchased_at, price_paid)
         VALUES ($1, $2, now(), $3)
         ON CONFLICT (user_id, episode_id) DO UPDATE
            SET purchased_at = now(), price_paid = $3, updated_at = now()
          WHERE reader_episode.purchased_at IS NULL
         RETURNING 1`,
        [userId, episodeId, price],
      )
      return result.rows.length === 1
    },

    /** Returns the new balance. */
    async debitBalance(userId: number, coins: number, tx: Queryable): Promise<number> {
      const result = await tx.query<{ balance: number }>(
        'UPDATE users SET balance = balance - $2 WHERE id = $1 RETURNING balance',
        [userId, coins],
      )
      return result.rows[0]!.balance
    },

    async insertPurchase(userId: number, episodeId: number, price: number, tx: Queryable): Promise<number> {
      const result = await tx.query<{ id: number }>(
        `INSERT INTO fin_transaction (user_id, type, coins, episode_id, status)
         VALUES ($1, 'purchase', -$3::int, $2, 'completed')
         RETURNING id::int AS id`,
        [userId, episodeId, price],
      )
      return result.rows[0]!.id
    },

    async creditAuthor(authorId: number, coins: number, tx: Queryable): Promise<void> {
      await tx.query('UPDATE author_profile SET earned_coins = earned_coins + $2 WHERE user_id = $1', [authorId, coins])
    },

    async earnedCoins(authorId: number): Promise<number> {
      const result = await db.query<{ earned: number }>(
        'SELECT earned_coins AS earned FROM author_profile WHERE user_id = $1',
        [authorId],
      )
      return result.rows[0]?.earned ?? 0
    },

    /**
     * Completed purchases of the author's episodes, hidden ones too, from the start of the day `from` to the end of
     * the day `to` by the clock of `timeZone`.
     */
    async salesOfAuthor(authorId: number, from: string, to: string, timeZone: string): Promise<SalesRowDto[]> {
      const result = await db.query<SalesRowDto>(
        `SELECT c.id AS "comicId", c.title AS "comicTitle", e.id AS "episodeId", e.number AS "episodeNumber",
                e.title AS "episodeTitle", count(*)::int AS sales, (-sum(t.coins))::int AS coins
           FROM fin_transaction t
           JOIN episode e ON e.id = t.episode_id
           JOIN comic c ON c.id = e.comic_id
          WHERE c.owner_id = $1 AND t.type = 'purchase' AND t.status = 'completed'
            AND t.created_at >= ($2::date)::timestamp AT TIME ZONE $4
            AND t.created_at < ($3::date + 1)::timestamp AT TIME ZONE $4
          GROUP BY c.id, e.id
          ORDER BY c.title, c.id, e.number`,
        [authorId, from, to, timeZone],
      )
      return result.rows
    },

    /** One page of the user's own operations, newest first. */
    async listTransactions(userId: number, limit: number, offset: number): Promise<TransactionRow[]> {
      const result = await db.query<TransactionRow>(
        `SELECT t.id::int AS id, t.type, t.status, t.created_at AS "createdAt", t.coins,
                t.amount_uah::float8 AS "amountUah", t.episode_id AS "episodeId",
                e.number AS "episodeNumber", e.title AS "episodeTitle", c.id AS "comicId", c.title AS "comicTitle"
           FROM fin_transaction t
           LEFT JOIN episode e ON e.id = t.episode_id
           LEFT JOIN comic c ON c.id = e.comic_id
          WHERE t.user_id = $1
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      )
      return result.rows
    },

    async countTransactions(userId: number): Promise<number> {
      const result = await db.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM fin_transaction WHERE user_id = $1',
        [userId],
      )
      return result.rows[0]!.total
    },
  }
}

export type FinanceRepository = ReturnType<typeof createFinanceRepository>
