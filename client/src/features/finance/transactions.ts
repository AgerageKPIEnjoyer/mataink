// What the rows of the transaction history say (screen 4.15).
import type { TransactionDto, TransactionStatus, TransactionType } from '@mataink/shared'
import { formatUah } from './packages.ts'

export const TYPE_LABELS: Record<TransactionType, string> = {
  top_up: 'Поповнення',
  purchase: 'Купівля епізоду',
}

export const STATUS_LABELS: Record<TransactionStatus, string> = {
  completed: 'Завершено',
  pending: 'Очікує',
  failed: 'Помилка',
}

/** «+500 C», «−10 C» (with a real minus sign). */
export const amountLabel = (coins: number): string => `${coins > 0 ? '+' : '−'}${Math.abs(coins)} C`

/** Green for coins coming in, plain for spending, faded for a payment that moved nothing. */
export function amountTone(transaction: Pick<TransactionDto, 'coins' | 'status'>): 'income' | 'expense' | 'void' {
  if (transaction.status === 'failed') return 'void'
  return transaction.coins > 0 ? 'income' : 'expense'
}

export function transactionDescription(transaction: TransactionDto): string {
  if (transaction.type === 'top_up') {
    return `Пакет ${transaction.coins} C = ${formatUah(transaction.amountUah ?? 0)}`
  }
  const { comic, episode } = transaction
  return comic && episode ? `${comic.title} – Епізод ${episode.number}` : 'Епізод'
}

/** «24 квітня 2026». The time zone can be fixed (tests); by default it is the reader's own. */
export function formatLongDate(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric', timeZone })
    .format(new Date(iso))
    .replace(/\s*р\.$/, '')
}
