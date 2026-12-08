// E-mail copies of the notifications about payments, moderation verdicts and new episodes (ТЗ 4.1.2-07, 4.1.5,
// 4.5.2-03).
// The notification rows are the queue. They are written by the transactions of those events; this file runs apart
// from them, so nothing that goes wrong here can undo a payment or a verdict.
// Logs carry ids and error codes only: never an address, a subject, a text or the message of an error.
import { REPORT_TIME_ZONE } from '@mataink/shared'
import { MailDeliveryError } from '../integrations/mail/mailClient.js'
import type { MailClient } from '../integrations/mail/mailClient.js'
import type { Logger } from '../logger.js'
import type { EmailType, UserRepository } from '../repositories/userRepository.js'

export const EMAIL_MAX_AGE_HOURS = 24
export const EMAIL_BATCH_SIZE = 50
/** Refused this many times, a notification is not tried again until the server restarts. */
export const MAX_REFUSALS = 5

const SUBJECTS: Record<EmailType, string> = {
  payment: 'MataInk: результат оплати',
  moderation: 'MataInk: рішення модератора',
  new_episode: 'MataInk: новий епізод',
}

/** «8 грудня 2026, 22:05», Kyiv time whatever the time zone of the machine. */
export function emailDate(date: Date): string {
  const zone = { timeZone: REPORT_TIME_ZONE }
  const day = new Intl.DateTimeFormat('uk-UA', { ...zone, day: 'numeric', month: 'long', year: 'numeric' })
    .format(date)
    .replace(/\s*р\.$/, '')
  const time = new Intl.DateTimeFormat('uk-UA', { ...zone, hour: '2-digit', minute: '2-digit' }).format(date)
  return `${day}, ${time}`
}

export function composeEmail(type: EmailType, message: string, createdAt: Date): { subject: string; text: string } {
  return {
    subject: SUBJECTS[type],
    text: [
      'Вітаємо!',
      '',
      message,
      '',
      `Дата: ${emailDate(createdAt)} (за Києвом)`,
      '',
      'Це сповіщення також є у вебзастосунку MataInk, у розділі «Сповіщення».',
      'Лист сформовано автоматично, відповідати на нього не потрібно.',
    ].join('\n'),
  }
}

export interface EmailDeliveryDependencies {
  users: UserRepository
  mail: MailClient
  logger: Logger
}

export function createEmailDelivery({ users, mail, logger }: EmailDeliveryDependencies) {
  // In memory: it starts again after a restart, and the age limit still ends the attempts.
  const refusals = new Map<number, number>()
  const givenUp = () => [...refusals].filter(([, count]) => count >= MAX_REFUSALS).map(([id]) => id)

  return {
    /**
     * Sends what is due, oldest first. A row is claimed (marked as sent) BEFORE sending, so a restart never sends it
     * twice; the price is that an e-mail is lost if the process dies in between. A failed send releases the claim.
     */
    async deliverPending(): Promise<void> {
      // A released row would otherwise be claimed again at once.
      const attempted: number[] = []

      while (attempted.length < EMAIL_BATCH_SIZE) {
        const claim = await users.claimNotificationForEmail([...attempted, ...givenUp()], EMAIL_MAX_AGE_HOURS)
        if (!claim) return
        attempted.push(claim.id)
        const details = { notificationId: claim.id, userId: claim.userId, type: claim.type }

        try {
          await mail.send({ to: claim.email, ...composeEmail(claim.type, claim.message, claim.createdAt) })
        } catch (error) {
          await users.releaseEmailClaim(claim.id, claim.claimedAt)
          const failure = error instanceof MailDeliveryError ? error : null
          const codes = { errorCode: failure?.errorCode, responseCode: failure?.responseCode }
          if (failure?.kind !== 'refused') {
            // The others would fail the same way: leave them for the next run.
            logger.warn('email_unreachable', { ...details, ...codes })
            return
          }
          const attempt = (refusals.get(claim.id) ?? 0) + 1
          refusals.set(claim.id, attempt)
          logger.warn('email_rejected', { ...details, ...codes, attempt })
          if (attempt >= MAX_REFUSALS) logger.error('email_abandoned', details)
          continue
        }

        refusals.delete(claim.id)
        logger.info('email_sent', details)
      }
    },
  }
}
