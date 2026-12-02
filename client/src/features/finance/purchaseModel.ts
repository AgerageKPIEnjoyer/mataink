/** What the purchase window shows for a price and a balance (screen 4.9, ТЗ 4.1.4-06). */
export type PurchaseSummary = { affordable: true; balanceAfter: number } | { affordable: false; missing: number }

export function purchaseSummary(price: number, balance: number): PurchaseSummary {
  return balance >= price ? { affordable: true, balanceAfter: balance - price } : { affordable: false, missing: price - balance }
}
