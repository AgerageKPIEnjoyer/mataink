// In-app notifications (ТЗ 4.1.4-17). This slice records the result of a payment; e-mail delivery comes later.
import { pluralize } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'
import type { UserRepository } from '../repositories/userRepository.js'

const coinsPhrase = (coins: number): string => `${coins} ${pluralize(coins, 'монету', 'монети', 'монет')}`

export const paymentSucceededMessage = (coins: number): string => `Баланс поповнено на ${coinsPhrase(coins)}`

export const paymentFailedMessage = (coins: number): string =>
  `Не вдалося поповнити баланс на ${coinsPhrase(coins)}: оплату відхилено`

export function createNotificationService({ users }: { users: UserRepository }) {
  return {
    paymentSucceeded(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentSucceededMessage(coins), tx)
    },

    paymentFailed(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentFailedMessage(coins), tx)
    },
  }
}

export type NotificationService = ReturnType<typeof createNotificationService>
