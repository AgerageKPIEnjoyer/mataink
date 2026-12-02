// Coins: packages, top-up, episode purchase and the transaction history. Used by the API and the client.
import * as z from 'zod'
import { MAX_ID, pageSchema } from './catalog.js'
import type { PageInfo } from './catalog.js'

export const PAYMENT_METHODS = ['google_pay', 'apple_pay'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/** What the payment gateway reports about a payment. */
export const PAYMENT_OUTCOMES = ['succeeded', 'failed'] as const
export type PaymentOutcome = (typeof PAYMENT_OUTCOMES)[number]

export const TRANSACTION_TYPES = ['top_up', 'purchase'] as const
export type TransactionType = (typeof TRANSACTION_TYPES)[number]

export const TRANSACTION_STATUSES = ['pending', 'completed', 'failed'] as const
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number]

export const TRANSACTIONS_PAGE_SIZE = 10
export const EPISODE_PRICE_MIN = 1
export const EPISODE_PRICE_MAX = 100
export const PROVIDER_PAYMENT_ID_MAX_LENGTH = 100

export const FINANCE_MESSAGES = {
  packageInvalid: 'Оберіть пакет зі списку',
  methodInvalid: 'Оберіть спосіб оплати',
  priceInvalid: 'Ціна має бути цілим числом від 1 до 100',
  outcomeInvalid: 'Невідомий результат оплати',
  eventInvalid: 'Некоректне повідомлення платіжного шлюзу',
} as const

const packageIdError = { error: FINANCE_MESSAGES.packageInvalid }
const priceError = { error: FINANCE_MESSAGES.priceInvalid }

/** Body of POST /api/payments/top-up. Only the package id: the amount of coins and the price live on the server. */
export const topUpSchema = z.object({
  packageId: z.number(packageIdError).int(packageIdError).min(1, packageIdError).max(MAX_ID, packageIdError),
  method: z.enum(PAYMENT_METHODS, { error: FINANCE_MESSAGES.methodInvalid }),
})

/** Body of the purchase request. The price is only a precondition: the charge always uses the price on the server. */
export const purchaseSchema = z.object({
  expectedPrice: z
    .number(priceError)
    .int(priceError)
    .min(EPISODE_PRICE_MIN, priceError)
    .max(EPISODE_PRICE_MAX, priceError),
})

export const sandboxCompleteSchema = z.object({
  outcome: z.enum(PAYMENT_OUTCOMES, { error: FINANCE_MESSAGES.outcomeInvalid }),
})

/** Body of the payment gateway webhook, parsed only after its signature was verified. */
export const paymentEventSchema = z.object({
  providerPaymentId: z.string().min(1).max(PROVIDER_PAYMENT_ID_MAX_LENGTH),
  status: z.enum(PAYMENT_OUTCOMES),
})

export type PaymentEvent = z.output<typeof paymentEventSchema>

export const transactionListQuerySchema = z.object({ page: pageSchema })

export type TopUpRequest = z.input<typeof topUpSchema>
export type PurchaseRequest = z.input<typeof purchaseSchema>
export type TransactionListQuery = z.output<typeof transactionListQuerySchema>

export interface CoinPackageDto {
  id: number
  coins: number
  priceUah: number
  /** Decoration only: the «Популярний» badge. */
  popular: boolean
}

/** 'sandbox': the training mode, where the client itself triggers the result of a payment. */
export type PaymentMode = 'sandbox' | 'live'

export interface CoinPackagesResponse {
  packages: CoinPackageDto[]
  paymentMode: PaymentMode
}

export interface TopUpResponse {
  transactionId: number
  status: 'pending'
  providerPaymentId: string
}

export interface PaymentStatusResponse {
  id: number
  status: TransactionStatus
  coins: number
}

export interface PurchaseResponse {
  purchased: true
  /** True when the episode had been bought before: nothing was charged this time. */
  alreadyPurchased: boolean
  balance: number
}

/** A financial operation (ТЗ 4.5.2-01). */
export interface TransactionDto {
  id: number
  type: TransactionType
  status: TransactionStatus
  /** ISO time. */
  createdAt: string
  /** The change of the balance: positive for a top-up, negative for a purchase. */
  coins: number
  /** Paid money; null for purchases. */
  amountUah: number | null
  /** The bought episode; null for top-ups. */
  episodeId: number | null
  episode: { number: number; title: string } | null
  comic: { id: number; title: string } | null
}

export interface TransactionListResponse extends PageInfo {
  items: TransactionDto[]
}
