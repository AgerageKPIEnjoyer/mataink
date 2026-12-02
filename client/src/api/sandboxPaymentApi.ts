// SANDBOX ONLY. Plays the part of the Google Pay / Apple Pay sheet of the emulated gateway: it tells the gateway how
// the payment ended. With a real provider this module (and its one caller) is removed.
import type { PaymentOutcome } from '@mataink/shared'
import { request } from './http.ts'

export const completeSandboxPayment = (providerPaymentId: string, outcome: PaymentOutcome) =>
  request<{ delivered: true }>(`/api/sandbox/payments/${encodeURIComponent(providerPaymentId)}/complete`, {
    method: 'POST',
    body: { outcome },
  })
