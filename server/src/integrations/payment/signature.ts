// Webhook signature: X-Signature = hex(HMAC-SHA256(secret, `${X-Timestamp}.` + raw body)).
// X-Timestamp is the Unix time in seconds; it is part of the signed text, so an old message cannot be replayed later.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { WebhookRejection } from './paymentGateway.js'

export const SIGNATURE_HEADER = 'x-signature'
export const TIMESTAMP_HEADER = 'x-timestamp'
export const TIMESTAMP_TOLERANCE_SECONDS = 5 * 60

const digest = (secret: string, timestamp: string, rawBody: Buffer | string): Buffer =>
  createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest()

export const signWebhook = (secret: string, timestamp: string, rawBody: Buffer | string): string =>
  digest(secret, timestamp, rawBody).toString('hex')

/** Null when the message is authentic and recent, otherwise why it is refused. */
export function checkSignature(
  secret: string,
  rawBody: Buffer,
  headers: IncomingHttpHeaders,
  nowMs: number,
): WebhookRejection | null {
  const signature = headers[SIGNATURE_HEADER]
  const timestamp = headers[TIMESTAMP_HEADER]
  if (typeof signature !== 'string' || typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp)) {
    return 'missing_headers'
  }
  // timingSafeEqual needs buffers of one length, so the format is checked first.
  if (!/^[0-9a-f]{64}$/i.test(signature) || !timingSafeEqual(Buffer.from(signature, 'hex'), digest(secret, timestamp, rawBody))) {
    return 'bad_signature'
  }
  const age = Math.floor(nowMs / 1000) - Number(timestamp)
  return Math.abs(age) > TIMESTAMP_TOLERANCE_SECONDS ? 'stale_timestamp' : null
}
