// What the application needs from a payment provider (ТЗ 4.1.4-05, 4.1.4-15, 4.1.4-16). Card data never passes
// through the application: the provider handles Google Pay / Apple Pay and only reports the result by a signed webhook.
import type { IncomingHttpHeaders } from 'node:http'
import type { PaymentEvent, PaymentMethod } from '@mataink/shared'

export interface NewPayment {
  amountUah: number
  method: PaymentMethod
  description: string
}

export type WebhookRejection = 'missing_headers' | 'bad_signature' | 'stale_timestamp' | 'bad_body'

export class WebhookRejectedError extends Error {
  readonly reason: WebhookRejection

  constructor(reason: WebhookRejection) {
    super(`webhook rejected: ${reason}`)
    this.name = 'WebhookRejectedError'
    this.reason = reason
  }
}

export interface PaymentGateway {
  createPayment(payment: NewPayment): Promise<{ providerPaymentId: string }>
  /** The event of an authentic webhook; throws WebhookRejectedError for anything else. */
  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): PaymentEvent
}
