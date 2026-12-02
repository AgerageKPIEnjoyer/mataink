import { describe, expect, it } from 'vitest'
import type { CoinPackageDto, TransactionDto } from '@mataink/shared'
import { ApiError, GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../../api/http.ts'
import { errorMessage, purchaseFailure } from './errors.ts'
import { defaultPackageId, formatUah, packageSubtitle, smallestSufficientPackage } from './packages.ts'
import { purchaseSummary } from './purchaseModel.ts'
import { amountLabel, amountTone, formatLongDate, transactionDescription } from './transactions.ts'

const packages: CoinPackageDto[] = [
  { id: 1, coins: 100, priceUah: 50, popular: false },
  { id: 2, coins: 500, priceUah: 200, popular: true },
  { id: 3, coins: 1000, priceUah: 350, popular: false },
]

describe('package selection', () => {
  it('finds the smallest package that covers the missing coins', () => {
    expect(smallestSufficientPackage(packages, 1)?.id).toBe(1)
    expect(smallestSufficientPackage(packages, 100)?.id).toBe(1)
    expect(smallestSufficientPackage(packages, 101)?.id).toBe(2)
    expect(smallestSufficientPackage([...packages].reverse(), 600)?.id).toBe(3)
    expect(smallestSufficientPackage(packages, 1001)).toBeNull()
  })

  it('preselects the popular package, or the smallest sufficient one for a shortfall', () => {
    expect(defaultPackageId(packages)).toBe(2)
    expect(defaultPackageId(packages, 7)).toBe(1)
    expect(defaultPackageId(packages, 5000)).toBe(3)
    expect(defaultPackageId(packages.map((item) => ({ ...item, popular: false })))).toBe(1)
    expect(defaultPackageId([])).toBeNull()
  })

  it('describes the packages as on the screen', () => {
    expect(packages.map((item) => packageSubtitle(item, packages))).toEqual([
      'Стартовий пакет',
      '500 C = 200 UAH',
      '1000 C = 350 UAH',
    ])
    expect(formatUah(49.5)).toBe('49,50 UAH')
  })
})

describe('purchaseSummary', () => {
  it('shows the balance after the purchase, or what is missing', () => {
    expect(purchaseSummary(10, 300)).toEqual({ affordable: true, balanceAfter: 290 })
    expect(purchaseSummary(10, 10)).toEqual({ affordable: true, balanceAfter: 0 })
    expect(purchaseSummary(10, 3)).toEqual({ affordable: false, missing: 7 })
  })
})

describe('error mapping', () => {
  const error = (status: number, code: ApiError['code'], details?: Record<string, number>) =>
    new ApiError(status, code, `message ${code}`, undefined, details)

  it('asks to confirm a changed price again', () => {
    expect(purchaseFailure(error(409, 'PRICE_CHANGED', { price: 15 }))).toEqual({
      kind: 'price_changed',
      price: 15,
      message: 'message PRICE_CHANGED',
    })
  })

  it('takes the real balance from an insufficient-funds answer', () => {
    expect(purchaseFailure(error(402, 'INSUFFICIENT_FUNDS', { required: 10, balance: 4, missing: 6 }))).toEqual({
      kind: 'insufficient',
      balance: 4,
    })
  })

  it('stops a blocked purchase', () => {
    expect(purchaseFailure(error(409, 'PURCHASES_BLOCKED')).kind).toBe('blocked')
  })

  it('reloads the episode when it is not what the window shows', () => {
    for (const code of ['EPISODE_FREE', 'OWN_EPISODE', 'NOT_FOUND'] as const) {
      expect(purchaseFailure(error(409, code))).toEqual({ kind: 'reload' })
    }
  })

  it('shows the message of anything else, and a generic one for the unknown', () => {
    expect(purchaseFailure(new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE))).toEqual({
      kind: 'error',
      message: NETWORK_ERROR_MESSAGE,
    })
    expect(purchaseFailure(error(409, 'PRICE_CHANGED')).kind).toBe('error')
    expect(errorMessage(new Error('internal'))).toBe(GENERIC_ERROR_MESSAGE)
  })
})

describe('transaction history rows', () => {
  const topUp: TransactionDto = {
    id: 1,
    type: 'top_up',
    status: 'completed',
    createdAt: '2026-04-24T10:00:00.000Z',
    coins: 500,
    amountUah: 200,
    episodeId: null,
    episode: null,
    comic: null,
  }
  const purchase: TransactionDto = {
    ...topUp,
    type: 'purchase',
    coins: -10,
    amountUah: null,
    episodeId: 9,
    episode: { number: 2, title: 'Тіні' },
    comic: { id: 1, title: 'Ascend of Titanblade' },
  }

  it('write the amount with its sign', () => {
    expect(amountLabel(500)).toBe('+500 C')
    expect(amountLabel(-10)).toBe('−10 C')
  })

  it('describe a top-up by its package and a purchase by its episode', () => {
    expect(transactionDescription(topUp)).toBe('Пакет 500 C = 200 UAH')
    expect(transactionDescription(purchase)).toBe('Ascend of Titanblade – Епізод 2')
  })

  it('colour money in, money out and a failed payment differently', () => {
    expect(amountTone(topUp)).toBe('income')
    expect(amountTone(purchase)).toBe('expense')
    expect(amountTone({ ...topUp, status: 'failed' })).toBe('void')
  })

  it('write the date in words', () => {
    expect(formatLongDate(topUp.createdAt, 'UTC')).toBe('24 квітня 2026')
  })
})
