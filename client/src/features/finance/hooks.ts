import { useEffect, useRef, useState } from 'react'
import type { PaymentMode, TopUpRequest } from '@mataink/shared'
import * as financeApi from '../../api/financeApi.ts'
import { completeSandboxPayment } from '../../api/sandboxPaymentApi.ts'
import { useAuth } from '../auth/useAuth.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { useNotifications } from '../notifications/notificationsContext.ts'
import { useResource } from '../useResource.ts'
import { purchaseFailure } from './errors.ts'
import { IDLE, runTopUp } from './topUpFlow.ts'
import type { TopUpState } from './topUpFlow.ts'

export const useCoinPackages = () => useResource(financeApi.getCoinPackages, 'coin-packages')

export function useTransactions(page: number) {
  const session = useSessionKey()
  return useResource(() => financeApi.getTransactions(page), `transactions:${page}:${session.key}`, session.ready)
}

/** One top-up window: starts payments, follows them and keeps the balance in the header current. */
export function useTopUp() {
  const { refreshUser } = useAuth()
  const { refresh: refreshNotifications } = useNotifications()
  const [state, setState] = useState<TopUpState>(IDLE)
  const running = useRef<AbortController | null>(null)

  // Closing the window stops the polling.
  useEffect(() => () => running.current?.abort(), [])

  async function pay(request: TopUpRequest, paymentMode: PaymentMode, simulateFailure: boolean) {
    // A second press while one payment is running must not create another.
    if (running.current) return
    const controller = new AbortController()
    running.current = controller
    try {
      await runTopUp({
        request,
        simulateFailure,
        requests: {
          createTopUp: financeApi.createTopUp,
          getPayment: financeApi.getPayment,
          completeSandbox: paymentMode === 'sandbox' ? completeSandboxPayment : null,
        },
        signal: controller.signal,
        onState: setState,
      })
    } finally {
      running.current = null
      // Also after the window was closed while waiting: the payment may have gone through.
      refreshUser().catch(() => undefined)
      refreshNotifications()
    }
  }

  return { state, pay, reset: () => setState(IDLE) }
}

export interface PurchaseTarget {
  comicId: number
  number: number
  price: number
}

/** The confirmation of one purchase. `onDone` runs when the episode has to be loaded again. */
export function usePurchase(target: PurchaseTarget, onDone: () => void) {
  const { setBalance, refreshUser } = useAuth()
  const { refresh: refreshNotifications } = useNotifications()
  const [changedPrice, setChangedPrice] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const price = changedPrice ?? target.price

  async function confirm() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setMessage(null)
    try {
      const result = await financeApi.purchaseEpisode(target.comicId, target.number, price)
      setBalance(result.balance)
      refreshNotifications()
      onDone()
    } catch (error) {
      const failure = purchaseFailure(error)
      if (failure.kind === 'reload') {
        refreshUser().catch(() => undefined)
        onDone()
        return
      }
      if (failure.kind === 'insufficient') {
        setBalance(failure.balance)
      } else {
        setMessage(failure.message)
        if (failure.kind === 'price_changed') setChangedPrice(failure.price)
        if (failure.kind === 'blocked') setBlocked(true)
      }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return { price, message, blocked, busy, confirm }
}
