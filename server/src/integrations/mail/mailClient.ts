// The only code that talks SMTP. Plain text only: no HTML, no attachments, no reading of files or addresses.
// A failure leaves here without nodemailer's message and server response, because both can hold the e-mail address.
import { createTransport } from 'nodemailer'

export interface OutgoingMail {
  to: string
  subject: string
  text: string
}

/** 'refused': the server answered and would not take this message. 'unreachable': there was no usable answer. */
export type MailFailureKind = 'refused' | 'unreachable'

export class MailDeliveryError extends Error {
  readonly kind: MailFailureKind
  readonly errorCode: string | undefined
  readonly responseCode: number | undefined

  constructor(kind: MailFailureKind, errorCode?: string, responseCode?: number) {
    super(`E-mail was not accepted: ${kind}`)
    this.name = 'MailDeliveryError'
    this.kind = kind
    this.errorCode = errorCode
    this.responseCode = responseCode
  }
}

export interface MailClient {
  /** Rejects with MailDeliveryError. */
  send(mail: OutgoingMail): Promise<void>
}

export interface MailTransport {
  sendMail(options: OutgoingMail & { from: string }): Promise<unknown>
}

const REFUSAL_CODES = new Set(['EENVELOPE', 'EMESSAGE'])

function toDeliveryError(error: unknown): MailDeliveryError {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown }
  const errorCode = typeof code === 'string' ? code : undefined
  const reply = typeof responseCode === 'number' ? responseCode : undefined
  const refused = reply !== undefined || (errorCode !== undefined && REFUSAL_CODES.has(errorCode))
  return new MailDeliveryError(refused ? 'refused' : 'unreachable', errorCode, reply)
}

export function createMailClient(transport: MailTransport, from: string): MailClient {
  return {
    async send({ to, subject, text }) {
      try {
        // Field by field, so that nothing else can ever travel along.
        await transport.sendMail({ from, to, subject, text })
      } catch (error) {
        throw toDeliveryError(error)
      }
    },
  }
}

/** Short timeouts: an unreachable server must not keep a run waiting. No login and no TLS settings (Mailpit). */
export const smtpOptions = (host: string, port: number) => ({
  host,
  port,
  secure: false,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10_000,
  disableFileAccess: true,
  disableUrlAccess: true,
})

export function createSmtpMailClient({ host, port, from }: { host: string; port: number; from: string }): MailClient {
  return createMailClient(createTransport(smtpOptions(host, port)), from)
}
