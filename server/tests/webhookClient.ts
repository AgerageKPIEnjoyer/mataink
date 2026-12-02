// Sends webhooks the way a payment gateway does; every part of the message can be spoiled on purpose.
import type { Express } from 'express'
import request from 'supertest'
import { signWebhook } from '../src/integrations/payment/signature.js'
import { paymentConfig } from './testApp.js'

export interface WebhookOptions {
  secret?: string
  /** Unix time in seconds put into X-Timestamp and signed. */
  timestamp?: number
  /** Sent instead of the correct signature. */
  signature?: string
  /** Sent instead of the signed body. */
  sentBody?: string
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000)

export function signedWebhook(body: string, options: WebhookOptions = {}) {
  const timestamp = String(options.timestamp ?? nowSeconds())
  return {
    timestamp,
    signature: options.signature ?? signWebhook(options.secret ?? paymentConfig.webhookSecret, timestamp, body),
    body: options.sentBody ?? body,
  }
}

export function sendWebhook(app: Express, body: string, options: WebhookOptions = {}) {
  const message = signedWebhook(body, options)
  return request(app)
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Timestamp', message.timestamp)
    .set('X-Signature', message.signature)
    .send(message.body)
}

export const eventBody = (providerPaymentId: string, status: 'succeeded' | 'failed' = 'succeeded'): string =>
  JSON.stringify({ providerPaymentId, status })
