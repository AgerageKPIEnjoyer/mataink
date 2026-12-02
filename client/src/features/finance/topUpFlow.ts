// The course of a top-up: idle → creating → waiting for confirmation → success, failed or timeout.
// No React here: the requests are passed in, so every path can be tested with fake timers.
import type { PaymentOutcome, PaymentStatusResponse, TopUpRequest, TopUpResponse, TransactionStatus } from '@mataink/shared'
import { ApiError } from '../../api/http.ts'
import { errorMessage } from './errors.ts'

export type TopUpState =
  /** The form. `error` says why the payment could not even be created. */
  | { step: 'idle'; error: string | null }
  | { step: 'creating' }
  | { step: 'waiting' }
  | { step: 'success'; coins: number }
  | { step: 'failed'; message: string }
  | { step: 'timeout' }

export const IDLE: TopUpState = { step: 'idle', error: null }

export const DECLINED_MESSAGE = 'Оплату відхилено. Кошти не списано, баланс не змінився'
export const UNDELIVERED_MESSAGE = 'Платіжний шлюз не підтвердив оплату. Створіть новий платіж'
export const TIMEOUT_MESSAGE =
  'Підтвердження оплати ще не надійшло. Якщо оплата пройде, баланс оновиться; статус видно в історії операцій'

export const POLL_INTERVAL_MS = 1000
export const POLL_TIMEOUT_MS = 15_000

export type PollResult = Exclude<TransactionStatus, 'pending'> | 'timeout' | 'aborted'

export interface PollOptions {
  fetchStatus: () => Promise<TransactionStatus>
  signal: AbortSignal
  intervalMs?: number
  timeoutMs?: number
}

/**
 * Asks for the status until the payment is no longer pending, the time is up or the signal aborts. A failed request
 * does not end the wait: the next one may succeed. The time limit also covers a request that never answers.
 */
export function pollPayment({
  fetchStatus,
  signal,
  intervalMs = POLL_INTERVAL_MS,
  timeoutMs = POLL_TIMEOUT_MS,
}: PollOptions): Promise<PollResult> {
  if (signal.aborted) return Promise.resolve('aborted')

  return new Promise((resolve) => {
    let finished = false
    let next: ReturnType<typeof setTimeout> | undefined
    const finish = (result: PollResult) => {
      if (finished) return
      finished = true
      clearTimeout(next)
      clearTimeout(limit)
      signal.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => finish('aborted')
    const limit = setTimeout(() => finish('timeout'), timeoutMs)
    signal.addEventListener('abort', onAbort)

    const ask = async () => {
      try {
        const status = await fetchStatus()
        if (status !== 'pending') finish(status)
      } catch {
        // Try again.
      }
      if (!finished) next = setTimeout(() => void ask(), intervalMs)
    }
    void ask()
  })
}

export interface TopUpRequests {
  createTopUp: (request: TopUpRequest) => Promise<TopUpResponse>
  getPayment: (transactionId: number) => Promise<PaymentStatusResponse>
  /** Sandbox mode only: tells the emulated gateway how the payment ended. Null with a real provider. */
  completeSandbox: ((providerPaymentId: string, outcome: PaymentOutcome) => Promise<unknown>) | null
}

export interface RunTopUpOptions {
  request: TopUpRequest
  /** The sandbox «Імітувати помилку оплати» box. */
  simulateFailure: boolean
  requests: TopUpRequests
  signal: AbortSignal
  onState: (state: TopUpState) => void
}

const finalState = (status: Exclude<PollResult, 'aborted'>, coins: number): TopUpState => {
  if (status === 'completed') return { step: 'success', coins }
  if (status === 'failed') return { step: 'failed', message: DECLINED_MESSAGE }
  return { step: 'timeout' }
}

/** One payment from the button press to its end. Reports nothing after the signal has aborted. */
export async function runTopUp({ request, simulateFailure, requests, signal, onState }: RunTopUpOptions): Promise<void> {
  const report = (state: TopUpState) => {
    if (!signal.aborted) onState(state)
  }

  report({ step: 'creating' })
  let payment: TopUpResponse
  try {
    payment = await requests.createTopUp(request)
  } catch (error) {
    report({ step: 'idle', error: errorMessage(error) })
    return
  }
  if (signal.aborted) return
  report({ step: 'waiting' })

  let coins = 0
  const fetchStatus = async () => {
    const current = await requests.getPayment(payment.transactionId)
    coins = current.coins
    return current.status
  }

  if (requests.completeSandbox) {
    try {
      await requests.completeSandbox(payment.providerPaymentId, simulateFailure ? 'failed' : 'succeeded')
    } catch (error) {
      // Without an answer the result may still have arrived, so only polling can tell.
      if (!(error instanceof ApiError && error.code === 'NETWORK_ERROR')) {
        // The gateway reported nothing: waiting would be pointless. One look makes sure it was not applied after all.
        const status = await fetchStatus().catch(() => 'pending' as const)
        if (status !== 'pending') {
          report(finalState(status, coins))
        } else {
          const gatewayFailure = error instanceof ApiError && error.code === 'PAYMENT_GATEWAY_ERROR'
          report({ step: 'failed', message: gatewayFailure ? UNDELIVERED_MESSAGE : errorMessage(error) })
        }
        return
      }
    }
  }

  const result = await pollPayment({ fetchStatus, signal })
  if (result !== 'aborted') report(finalState(result, coins))
}

/** The window cannot be closed while the payment is being created: its outcome would be lost. */
export const canCloseTopUp = (state: TopUpState): boolean => state.step !== 'creating'
