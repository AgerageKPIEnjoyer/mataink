// In-app notifications (ТЗ 4.1.4-17, 4.1.5): results of payments, moderation verdicts and new episodes of the comics in
// a reader's library, and reading them back.
// The e-mail copies are sent apart from these, by emailDelivery.ts.
import { NOTIFICATIONS_PAGE_SIZE, pluralize } from '@mataink/shared'
import type { ModerationVerdict, NotificationListResponse, UnreadCountResponse } from '@mataink/shared'
import type { Queryable } from '../db/transaction.js'
import { notFoundError } from '../errors.js'
import type { UserRepository } from '../repositories/userRepository.js'

const coinsPhrase = (coins: number): string => `${coins} ${pluralize(coins, 'монету', 'монети', 'монет')}`

export const paymentSucceededMessage = (coins: number): string => `Баланс поповнено на ${coinsPhrase(coins)}`

export const paymentFailedMessage = (coins: number): string =>
  `Не вдалося поповнити баланс на ${coinsPhrase(coins)}: оплату відхилено`

export interface PurchaseNotice {
  comicTitle: string
  episodeNumber: number
  episodeTitle: string
  price: number
}

/** After a minus sign the number stands in the nominative: «−1 монета», «−2 монети», «−10 монет». */
export const purchaseMessage = (notice: PurchaseNotice): string =>
  `Придбано епізод ${notice.episodeNumber} «${notice.episodeTitle}» коміксу «${notice.comicTitle}»: ` +
  `−${notice.price} ${pluralize(notice.price, 'монета', 'монети', 'монет')}`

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

export interface NewEpisodeNotice {
  episodeId: number
  comicTitle: string
  episodeNumber: number
  episodeTitle: string
}

// Titles are at most 100 characters each and the column has no limit, so nothing is cut.
export const newEpisodeMessage = (notice: Omit<NewEpisodeNotice, 'episodeId'>): string =>
  `Новий епізод коміксу «${notice.comicTitle}»: епізод ${notice.episodeNumber} «${notice.episodeTitle}»`

export function createNotificationService({ users }: { users: UserRepository }) {
  const unreadOf = async (userId: number): Promise<UnreadCountResponse> => ({
    unreadCount: await users.countUnreadNotifications(userId),
  })

  return {
    async list(userId: number, page: number): Promise<NotificationListResponse> {
      const [counts, rows] = await Promise.all([
        users.countNotifications(userId),
        users.listNotifications(userId, NOTIFICATIONS_PAGE_SIZE, (page - 1) * NOTIFICATIONS_PAGE_SIZE),
      ])
      return {
        items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
        page,
        pageSize: NOTIFICATIONS_PAGE_SIZE,
        total: counts.total,
        totalPages: Math.ceil(counts.total / NOTIFICATIONS_PAGE_SIZE),
        unreadCount: counts.unread,
      }
    },

    unreadCount: unreadOf,

    /** Another user's notification is answered like a missing one. */
    async markRead(userId: number, notificationId: number): Promise<UnreadCountResponse> {
      if (!(await users.markNotificationRead(userId, notificationId))) {
        throw notFoundError()
      }
      return unreadOf(userId)
    },

    async markAllRead(userId: number): Promise<UnreadCountResponse> {
      await users.markAllNotificationsRead(userId)
      return unreadOf(userId)
    },

    moderationVerdict(userId: number, notice: VerdictNotice, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'moderation', moderationVerdictMessage(notice), tx)
    },

    /**
     * Tells every reader who keeps the comic in their library that an episode came out. Call it once, in the
     * transaction that publishes the episode: nothing here looks for an earlier notification.
     */
    newEpisode(notice: NewEpisodeNotice, tx: Queryable): Promise<void> {
      return users.notifyLibraryReaders(notice.episodeId, newEpisodeMessage(notice), tx)
    },

    paymentSucceeded(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentSucceededMessage(coins), tx)
    },

    /**
     * Tells the buyer that an episode was bought. In the application only: the reader has just seen the result, so an
     * e-mail for every purchase would be noise (ТЗ 4.1.5 names the result of a payment, not of a purchase). It is
     * stamped as e-mailed at once, so the e-mail job leaves it alone. Call it inside the purchase transaction.
     */
    purchaseCompleted(userId: number, notice: PurchaseNotice, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', purchaseMessage(notice), tx, { alreadyEmailed: true })
    },

    paymentFailed(userId: number, coins: number, tx: Queryable): Promise<void> {
      return users.insertNotification(userId, 'payment', paymentFailedMessage(coins), tx)
    },
  }
}

export type NotificationService = ReturnType<typeof createNotificationService>
