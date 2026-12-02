import type {
  CoinPackagesResponse,
  PaymentStatusResponse,
  PurchaseResponse,
  TopUpRequest,
  TopUpResponse,
  TransactionListResponse,
} from '@mataink/shared'
import { request } from './http.ts'

export const getCoinPackages = () => request<CoinPackagesResponse>('/api/coin-packages')

export const createTopUp = (data: TopUpRequest) =>
  request<TopUpResponse>('/api/payments/top-up', { method: 'POST', body: data })

export const getPayment = (transactionId: number) => request<PaymentStatusResponse>(`/api/payments/${transactionId}`)

/** `expectedPrice` is the price the user saw; the server refuses the purchase if it has changed. */
export const purchaseEpisode = (comicId: number, number: number, expectedPrice: number) =>
  request<PurchaseResponse>(`/api/comics/${comicId}/episodes/${number}/purchase`, {
    method: 'POST',
    body: { expectedPrice },
  })

export const getTransactions = (page: number) => request<TransactionListResponse>(`/api/transactions?page=${page}`)
