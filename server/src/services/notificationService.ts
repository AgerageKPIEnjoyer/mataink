// In-app notifications (ТЗ 4.1.4-17, 4.1.5): results of payments and moderation verdicts. E-mail delivery comes later.
import { pluralize } from '@mataink/shared'
import type { ModerationVerdict } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'
import type { UserRepository } from '../repositories/userRepository.js'

const coinsPhrase = (coins: number): string => `${coins} ${pluralize(coins, 'монету', 'монети', 'монет')}`

export const paymentSucceededMessage = (coins: number): string => `Баланс поповнено на ${coinsPhrase(coins)}`

export const paymentFailedMessage = (coins: number): string =>
  `Не вдалося поповнити баланс на ${coinsPhrase(coins)}: оплату відхилено`

export interface VerdictNotice {
  verdict: ModerationVerdict
  comicTitle: string
  episodeNumber: number
  episodeTitle: string
  comment: string | null
  /** Approved, but readers have to wait for the publication date. */
  scheduled: boolean
}

/** The report to the author, with the reasons for a return or a rejection (ТЗ 4.1.2-19). */
export function moderationVerdictMessage(notice: VerdictNotice): string {
  const episode = `Епізод ${notice.episodeNumber} «${notice.episodeTitle}» коміксу «${notice.comicTitle}»`
  const outcomes: Record<ModerationVerdict, string> = {
    approve: notice.scheduled
      ? 'схвалено. Читачі побачать його в призначену дату публікації'
      : 'схвалено й опубліковано',
    return: 'повернено на доопрацювання',
    reject: 'відхилено',
  }
  const message = `${episode} ${outcomes[notice.verdict]}`
  return notice.comment ? `${message}\nКоментар модератора: ${notice.comment}` : message
}

export function createNotificationService({ users }: { users: UserRepository }) {
  return {
    moderationVerdict(userId: number, notice: VerdictNotice, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'moderation', moderationVerdictMessage(notice), tx)
    },

    paymentSucceeded(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentSucceededMessage(coins), tx)
    },

    paymentFailed(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentFailedMessage(coins), tx)
    },
  }
}

export type NotificationService = ReturnType<typeof createNotificationService>
