// The emulated gateway of the training implementation (ТЗ 4.1.4-16): no provider, no money, no card data.
// Its "provider side" is deliverWebhook, which sends a signed result to the API over real HTTP, so that the whole
// signature path is exercised exactly as with a real provider.
import { randomUUID } from 'node:crypto'
import { paymentEventSchema } from '@mataink/shared'
import type { PaymentEvent } from '@mataink/shared'
import { WebhookRejectedError } from './paymentGateway.js'
import type { PaymentGateway } from './paymentGateway.js'
import { checkSignature, SIGNATURE_HEADER, signWebhook, TIMESTAMP_HEADER } from './signature.js'

export const WEBHOOK_PATH = '/api/payments/webhook'
const DELIVERY_TIMEOUT_MS = 5000

/** The result could not be handed to the API; the payment stays pending. */
export class WebhookDeliveryError extends Error {
  /** The HTTP status of the answer; undefined when there was none. */
  readonly status: number | undefined

  constructor(status: number | undefined) {
    super('webhook delivery failed')
    this.name = 'WebhookDeliveryError'
    this.status = status
  }
}

export interface SandboxProvider {
  deliverWebhook(event: PaymentEvent): Promise<void>
}

export interface SandboxGatewayOptions {
  webhookSecret: string
  webhookBaseUrl: string
  now?: () => number
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function createSandboxGateway({
  webhookSecret,
  webhookBaseUrl,
  now = Date.now,
}: SandboxGatewayOptions): PaymentGateway & SandboxProvider {
  return {
    createPayment() {
      return Promise.resolve({ providerPaymentId: `sbx_${randomUUID()}` })
    },

    verifyWebhook(rawBody, headers) {
      const rejection = checkSignature(webhookSecret, rawBody, headers, now())
      if (rejection) {
        throw new WebhookRejectedError(rejection)
      }
      const event = paymentEventSchema.safeParse(parseJson(rawBody.toString('utf8')))
      if (!event.success) {
        throw new WebhookRejectedError('bad_body')
      }
      return event.data
    },

    async deliverWebhook(event) {
      const body = JSON.stringify(event)
      const timestamp = String(Math.floor(now() / 1000))
      let response: Response
      try {
        response = await fetch(`${webhookBaseUrl}${WEBHOOK_PATH}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [TIMESTAMP_HEADER]: timestamp,
            [SIGNATURE_HEADER]: signWebhook(webhookSecret, timestamp, body),
          },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        })
        await response.arrayBuffer()
      } catch {
        throw new WebhookDeliveryError(undefined)
      }
      if (!response.ok) {
        throw new WebhookDeliveryError(response.status)
      }
    },
  }
}
