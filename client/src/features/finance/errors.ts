// Errors of money requests, turned into what the windows do next.
import { ApiError, GENERIC_ERROR_MESSAGE } from '../../api/http.ts'

/** The server writes its messages for users; anything else gets the generic text. */
export const errorMessage = (error: unknown): string => (error instanceof ApiError ? error.message : GENERIC_ERROR_MESSAGE)

export type PurchaseFailure =
  /** Nothing was charged; the user has to confirm the new price. */
  | { kind: 'price_changed'; price: number; message: string }
  /** The balance on the server is lower than the window assumed. */
  | { kind: 'insufficient'; balance: number }
  | { kind: 'blocked'; message: string }
  /** The episode is not what the window shows any more (free, own, gone): it has to be loaded again. */
  | { kind: 'reload' }
  /** Anything else, including a lost connection. Trying again is safe: an episode is never charged twice. */
  | { kind: 'error'; message: string }

export function purchaseFailure(error: unknown): PurchaseFailure {
  if (!(error instanceof ApiError)) {
    return { kind: 'error', message: GENERIC_ERROR_MESSAGE }
  }
  const { price, balance } = error.details ?? {}
  if (error.code === 'PRICE_CHANGED' && price !== undefined) {
    return { kind: 'price_changed', price, message: error.message }
  }
  if (error.code === 'INSUFFICIENT_FUNDS' && balance !== undefined) {
    return { kind: 'insufficient', balance }
  }
  if (error.code === 'PURCHASES_BLOCKED') {
    return { kind: 'blocked', message: error.message }
  }
  if (error.code === 'EPISODE_FREE' || error.code === 'OWN_EPISODE' || error.code === 'NOT_FOUND') {
    return { kind: 'reload' }
  }
  return { kind: 'error', message: error.message }
}
