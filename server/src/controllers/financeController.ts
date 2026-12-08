// Money endpoints (ТЗ 4.1.4): packages, top-up, purchase, history, and the payment gateway webhook.
import express, { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import {
  PROVIDER_PAYMENT_ID_MAX_LENGTH,
  purchaseSchema,
  sandboxCompleteSchema,
  topUpSchema,
  transactionListQuerySchema,
} from '@mataink/shared'
import { notFoundError, unauthorizedError } from '../errors.js'
import { requireRole } from '../middleware/auth.js'
import { limitSmallBody, SMALL_BODY_MAX_BYTES } from '../middleware/bodyLimit.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { TransactionService } from '../services/transactionService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface FinanceControllerDependencies {
  transactions: TransactionService
  requireAuth: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
}

function userIdOf(req: Request): number {
  if (!req.auth) {
    throw unauthorizedError()
  }
  return req.auth.userId
}

// Balances and operations are personal data.
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
}

function parseProviderPaymentId(value: string | string[] | undefined): string {
  if (typeof value !== 'string' || value.length > PROVIDER_PAYMENT_ID_MAX_LENGTH || !/^[\w-]+$/.test(value)) {
    throw notFoundError()
  }
  return value
}

/** Mounted under /api. A moderator is not a reader and gets 403 on everything but the price list (ТЗ 4.1.2-23). */
export function createFinanceController({ transactions, requireAuth, rateLimiters }: FinanceControllerDependencies): Router {
  const router = Router()
  // The limiters come after these, so they count per user.
  const reader = [noStore, requireAuth, requireRole('reader')]

  // Public: guests may look at the price list (ТЗ 4.1.4-02).
  router.get('/coin-packages', rateLimiters.read, noStore, async (_req, res) => {
    res.json(await transactions.listPackages())
  })

  router.post('/payments/top-up', reader, rateLimiters.topUp, async (req: Request, res: express.Response) => {
    const input = parseInput(topUpSchema, req.body)
    res.status(201).json(await transactions.createTopUp(userIdOf(req), input))
  })

  router.get('/payments/:id', reader, rateLimiters.read, async (req: Request, res: express.Response) => {
    res.json(await transactions.getPayment(userIdOf(req), parseId(req.params.id)))
  })

  router.post(
    '/comics/:comicId/episodes/:number/purchase',
    reader,
    rateLimiters.purchase,
    async (req: Request, res: express.Response) => {
      const comicId = parseId(req.params.comicId)
      const number = parseId(req.params.number)
      const { expectedPrice } = parseInput(purchaseSchema, req.body)
      res.json(await transactions.purchaseEpisode(userIdOf(req), comicId, number, expectedPrice))
    },
  )

  router.get('/transactions', reader, rateLimiters.read, async (req: Request, res: express.Response) => {
    const { page } = parseInput(transactionListQuerySchema, req.query)
    res.json(await transactions.listTransactions(userIdOf(req), page))
  })

  return router
}

/** Mounted under /api/sandbox, and only in the sandbox mode: the "payment sheet" of the emulated gateway. */
export function createSandboxPaymentController({
  transactions,
  requireAuth,
  rateLimiters,
}: FinanceControllerDependencies): Router {
  const router = Router()

  router.post(
    '/payments/:providerPaymentId/complete',
    [noStore, requireAuth, requireRole('reader')],
    rateLimiters.sandbox,
    async (req: Request, res: express.Response) => {
      const providerPaymentId = parseProviderPaymentId(req.params.providerPaymentId)
      const { outcome } = parseInput(sandboxCompleteSchema, req.body)
      await transactions.completeSandboxPayment(userIdOf(req), providerPaymentId, outcome)
      res.json({ delivered: true })
    },
  )

  return router
}

/**
 * Mounted at the webhook path BEFORE the JSON parser of the application: the signature covers the exact bytes that
 * were sent, so the body must not be parsed (or re-serialized) before it is verified. No login: the signature is it.
 */
export function createPaymentWebhookController({
  transactions,
  rateLimiters,
}: Omit<FinanceControllerDependencies, 'requireAuth'>): Router {
  const router = Router()

  const rawBodyParser = express.raw({ type: () => true, limit: SMALL_BODY_MAX_BYTES, inflate: false })
  router.post('/', rateLimiters.webhook, limitSmallBody(), rawBodyParser, async (req, res) => {
    // Without a body the parser leaves req.body unset.
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    await transactions.handleWebhook(rawBody, req.headers)
    res.json({ received: true })
  })

  return router
}
