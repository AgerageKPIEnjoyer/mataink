// Money (ТЗ 4.1.4): coin top-up through the payment gateway, episode purchase, the history of operations and the
// sales report of an author.
// Logs of this service carry only user ids, transaction ids, gateway payment ids and coin amounts.
import type { IncomingHttpHeaders } from 'node:http'
import { CABINET_MESSAGES, REPORT_DEFAULT_DAYS, REPORT_TIME_ZONE, TRANSACTIONS_PAGE_SIZE } from '@mataink/shared'
import type {
  AuthorFinanceResponse,
  CoinPackagesResponse,
  FinanceQuery,
  PaymentEvent,
  PaymentOutcome,
  PaymentStatusResponse,
  PurchaseResponse,
  TopUpRequest,
  TopUpResponse,
  TransactionDto,
  TransactionListResponse,
} from '@mataink/shared'
import type { TransactionRunner } from '../db/transaction.js'
import {
  episodeFreeError,
  insufficientFundsError,
  invalidSignatureError,
  notFoundError,
  ownEpisodeError,
  packageNotFoundError,
  paymentGatewayError,
  priceChangedError,
  purchasesBlockedError,
  unauthorizedError,
  validationError,
} from '../errors.js'
import { WebhookRejectedError } from '../integrations/payment/paymentGateway.js'
import type { PaymentGateway } from '../integrations/payment/paymentGateway.js'
import { WebhookDeliveryError } from '../integrations/payment/sandboxGateway.js'
import type { SandboxProvider } from '../integrations/payment/sandboxGateway.js'
import type { Logger } from '../logger.js'
import type { ComicRepository } from '../repositories/comicRepository.js'
import type { FinanceRepository, TransactionRow } from '../repositories/financeRepository.js'
import type { NotificationService } from './notificationService.js'

/** Which package carries the «Популярний» badge (screen 4.8). Decoration only. */
export const POPULAR_PACKAGE_COINS = 500

export interface TransactionServiceDependencies {
  finance: FinanceRepository
  comics: ComicRepository
  notifications: NotificationService
  gateway: PaymentGateway
  /** The provider side of the emulated gateway; null outside the sandbox mode. */
  sandbox: SandboxProvider | null
  runInTransaction: TransactionRunner
  logger: Logger
}

const toTransactionDto = (row: TransactionRow): TransactionDto => ({
  id: row.id,
  type: row.type,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  coins: row.coins,
  amountUah: row.amountUah,
  episodeId: row.episodeId,
  episode: row.episodeNumber === null ? null : { number: row.episodeNumber, title: row.episodeTitle ?? '' },
  comic: row.comicId === null ? null : { id: row.comicId, title: row.comicTitle ?? '' },
})

const kyivDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: REPORT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** The days of the report. Without `to` it ends today; without `from` it covers the last 30 days up to its end. */
export function reportPeriod({ from, to }: FinanceQuery, now: Date = new Date()): { from: string; to: string } {
  const end = to ?? kyivDay.format(now)
  const start = new Date(`${end}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - (REPORT_DEFAULT_DAYS - 1))
  const period = { from: from ?? start.toISOString().slice(0, 10), to: end }
  if (period.from > period.to) {
    throw validationError({ from: CABINET_MESSAGES.periodOrder })
  }
  return period
}

export function createTransactionService(deps: TransactionServiceDependencies) {
  const { finance, comics, notifications, gateway, sandbox, runInTransaction, logger } = deps

  function verifyEvent(rawBody: Buffer, headers: IncomingHttpHeaders): PaymentEvent {
    try {
      return gateway.verifyWebhook(rawBody, headers)
    } catch (error) {
      if (!(error instanceof WebhookRejectedError)) {
        throw error
      }
      // Never the signature, the body or the secret.
      logger.warn('payment_webhook_rejected', { reason: error.reason })
      throw error.reason === 'bad_body' ? validationError() : invalidSignatureError()
    }
  }

  return {
    async listPackages(): Promise<CoinPackagesResponse> {
      const packages = await finance.listActivePackages()
      return {
        packages: packages.map((item) => ({ ...item, popular: item.coins === POPULAR_PACKAGE_COINS })),
        paymentMode: sandbox ? 'sandbox' : 'live',
      }
    },

    /** Starts a payment. The balance changes only when the gateway confirms it by a webhook. */
    async createTopUp(userId: number, request: TopUpRequest): Promise<TopUpResponse> {
      const coinPackage = await finance.findActivePackage(request.packageId)
      if (!coinPackage) {
        throw packageNotFoundError()
      }
      const { providerPaymentId } = await gateway.createPayment({
        amountUah: coinPackage.priceUah,
        method: request.method,
        description: `MataInk: ${coinPackage.coins} C`,
      })
      const topUp = await finance.insertPendingTopUp({ userId, packageId: coinPackage.id, providerPaymentId })
      logger.info('payment_created', { userId, transactionId: topUp.id, providerPaymentId, coins: topUp.coins })
      return { transactionId: topUp.id, status: 'pending', providerPaymentId }
    },

    async getPayment(userId: number, transactionId: number): Promise<PaymentStatusResponse> {
      const topUp = await finance.findOwnTopUp(userId, transactionId)
      if (!topUp) {
        throw notFoundError()
      }
      return { id: topUp.id, status: topUp.status, coins: topUp.coins }
    },

    /**
     * Applies a payment result at most once (ТЗ 4.1.4-15). The row lock makes parallel copies of one event wait for
     * each other; whoever comes second sees a status that is no longer "pending" and changes nothing.
     */
    async handleWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): Promise<void> {
      const event = verifyEvent(rawBody, headers)
      const { providerPaymentId } = event

      const outcome = await runInTransaction(async (tx) => {
        const topUp = await finance.lockTopUpByProviderId(providerPaymentId, tx)
        if (!topUp) {
          return { kind: 'unknown' as const }
        }
        if (topUp.status !== 'pending') {
          return { kind: 'duplicate' as const, topUp }
        }
        if (event.status === 'succeeded') {
          await finance.setTransactionStatus(topUp.id, 'completed', tx)
          await finance.creditBalance(topUp.userId, topUp.coins, tx)
          await notifications.paymentSucceeded(topUp.userId, topUp.coins, tx)
          return { kind: 'credited' as const, topUp }
        }
        await finance.setTransactionStatus(topUp.id, 'failed', tx)
        await notifications.paymentFailed(topUp.userId, topUp.coins, tx)
        return { kind: 'declined' as const, topUp }
      })

      if (outcome.kind === 'unknown') {
        logger.warn('payment_webhook_unknown', { providerPaymentId })
        throw notFoundError()
      }
      const details = {
        userId: outcome.topUp.userId,
        transactionId: outcome.topUp.id,
        providerPaymentId,
        coins: outcome.topUp.coins,
      }
      if (outcome.kind === 'duplicate') {
        logger.info('payment_webhook_duplicate', details)
        return
      }
      logger.info('payment_webhook_accepted', details)
      logger.info(outcome.kind === 'credited' ? 'payment_credited' : 'payment_failed', details)
    },

    /** Sandbox mode only: lets the emulated provider report the result of the caller's own payment. */
    async completeSandboxPayment(userId: number, providerPaymentId: string, outcome: PaymentOutcome): Promise<void> {
      if (!sandbox) {
        throw notFoundError()
      }
      const topUp = await finance.findOwnTopUpByProviderId(userId, providerPaymentId)
      if (!topUp) {
        throw notFoundError()
      }
      try {
        await sandbox.deliverWebhook({ providerPaymentId, status: outcome })
      } catch (error) {
        if (!(error instanceof WebhookDeliveryError)) {
          throw error
        }
        logger.error('payment_delivery_failed', {
          userId,
          transactionId: topUp.id,
          providerPaymentId,
          status: error.status,
        })
        throw paymentGatewayError()
      }
    },

    /**
     * Buys an episode: debit, ledger row, access and the author's earnings in ONE transaction (ТЗ 4.1.4-14).
     *
     * LOCK ORDER (keep it when changing this method):
     *   1. the buyer's users row is locked FIRST, so all purchases and credits of one user run one after another and
     *      the balance read here stays true until the commit;
     *   2. then the buyer's reader_episode row, the debit and the ledger row;
     *   3. the author_profile credit is the LAST statement. Many buyers share an author's row, so it is held for the
     *      shortest possible time, and nobody holding it ever waits for another lock.
     * Every query runs on the transaction's client: taking a second pool connection here could exhaust the pool.
     *
     * Repeating a request is safe: an episode that is already bought is reported as such and nothing is charged.
     * That check comes before the price and blocking checks, so a retry succeeds even if those have changed since.
     */
    async purchaseEpisode(
      userId: number,
      comicId: number,
      number: number,
      expectedPrice: number,
    ): Promise<PurchaseResponse> {
      const outcome = await runInTransaction(async (tx) => {
        const balance = await finance.lockBalance(userId, tx)
        if (balance === null) {
          throw unauthorizedError()
        }
        const access = await comics.findComicAccess(comicId, userId, tx)
        const episode = access ? await comics.findEpisodeForReading(comicId, number, userId, access, tx) : null
        if (!episode) {
          throw notFoundError()
        }
        const already = { kind: 'already' as const, balance }
        if (episode.purchased) {
          return already
        }
        const { price } = episode
        if (episode.access === 'free' || price === null) {
          throw episodeFreeError()
        }
        if (episode.ownerId === userId) {
          throw ownEpisodeError()
        }
        if (episode.purchasesBlocked) {
          logger.warn('purchase_blocked', { userId, coins: price })
          throw purchasesBlockedError()
        }
        if (price !== expectedPrice) {
          throw priceChangedError(price)
        }
        if (!(await finance.grantAccess(userId, episode.episodeId, price, tx))) {
          return already
        }
        if (balance < price) {
          // Throwing rolls back the access granted above.
          logger.info('purchase_insufficient', { userId, coins: price })
          throw insufficientFundsError(price, balance)
        }
        const newBalance = await finance.debitBalance(userId, price, tx)
        const transactionId = await finance.insertPurchase(userId, episode.episodeId, price, tx)
        // The buyer's own row only (already locked): it never waits for anybody, so creditAuthor stays the last statement.
        await notifications.purchaseCompleted(
          userId,
          { comicTitle: episode.comicTitle, episodeNumber: episode.number, episodeTitle: episode.title, price },
          tx,
        )
        await finance.creditAuthor(episode.ownerId, price, tx)
        return { kind: 'purchased' as const, balance: newBalance, transactionId, price }
      })

      if (outcome.kind === 'purchased') {
        logger.info('purchase_completed', { userId, transactionId: outcome.transactionId, coins: outcome.price })
      }
      return { purchased: true, alreadyPurchased: outcome.kind === 'already', balance: outcome.balance }
    },

    /** What an author has earned, and the sales of the period by work and episode. */
    async authorFinance(authorId: number, query: FinanceQuery): Promise<AuthorFinanceResponse> {
      const { from, to } = reportPeriod(query)
      const [balance, rows] = await Promise.all([
        finance.earnedCoins(authorId),
        finance.salesOfAuthor(authorId, from, to, REPORT_TIME_ZONE),
      ])
      return {
        balance,
        from,
        to,
        rows,
        totalSales: rows.reduce((total, row) => total + row.sales, 0),
        totalCoins: rows.reduce((total, row) => total + row.coins, 0),
      }
    },

    async listTransactions(userId: number, page: number): Promise<TransactionListResponse> {
      const [total, rows] = await Promise.all([
        finance.countTransactions(userId),
        finance.listTransactions(userId, TRANSACTIONS_PAGE_SIZE, (page - 1) * TRANSACTIONS_PAGE_SIZE),
      ])
      return {
        items: rows.map(toTransactionDto),
        page,
        pageSize: TRANSACTIONS_PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / TRANSACTIONS_PAGE_SIZE),
      }
    },
  }
}

export type TransactionService = ReturnType<typeof createTransactionService>
