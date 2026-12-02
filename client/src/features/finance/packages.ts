// Coin packages in the top-up window (screen 4.8). Packages and prices come from the server; nothing is computed
// here except what is highlighted and written under a package.
import type { CoinPackageDto } from '@mataink/shared'

/** The smallest package that covers the missing coins; null when even the largest one is too small. */
export function smallestSufficientPackage(packages: CoinPackageDto[], missing: number): CoinPackageDto | null {
  const sufficient = packages.filter((item) => item.coins >= missing).sort((a, b) => a.coins - b.coins)
  return sufficient[0] ?? null
}

const largestPackage = (packages: CoinPackageDto[]): CoinPackageDto | undefined =>
  [...packages].sort((a, b) => b.coins - a.coins)[0]

/**
 * The package selected when the window opens: with a shortfall the smallest sufficient one (or the largest, if none
 * is enough), otherwise the popular one, otherwise the first.
 */
export function defaultPackageId(packages: CoinPackageDto[], missing?: number): number | null {
  const chosen =
    missing === undefined
      ? (packages.find((item) => item.popular) ?? packages[0])
      : (smallestSufficientPackage(packages, missing) ?? largestPackage(packages))
  return chosen?.id ?? null
}

export const formatUah = (amount: number): string =>
  `${Number.isInteger(amount) ? amount : amount.toFixed(2).replace('.', ',')} UAH`

export function packageSubtitle(item: CoinPackageDto, packages: CoinPackageDto[]): string {
  const smallest = packages.every((other) => other.coins >= item.coins)
  return smallest ? 'Стартовий пакет' : `${item.coins} C = ${formatUah(item.priceUah)}`
}
