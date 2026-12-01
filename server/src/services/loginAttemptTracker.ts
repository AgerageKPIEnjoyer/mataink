// Gives e-mails without an account the same lock as real accounts, so the lock message does not reveal which
// e-mails are registered. Kept in memory: it is reset when the server restarts.

const DEFAULT_MAX_ENTRIES = 10_000

interface Entry {
  count: number
  lockedUntil: number | null
}

export interface LoginAttemptTrackerOptions {
  maxAttempts: number
  lockSeconds: number
  maxEntries?: number
  now?: () => number
}

export function createLoginAttemptTracker(options: LoginAttemptTrackerOptions) {
  const { maxAttempts, lockSeconds, maxEntries = DEFAULT_MAX_ENTRIES, now = Date.now } = options
  const entries = new Map<string, Entry>()

  return {
    /** Same contract as UserRepository.reserveLoginAttempt. */
    reserve(key: string): { lockedNow: boolean } | null {
      const entry = entries.get(key)
      if (entry && entry.lockedUntil !== null && entry.lockedUntil > now()) {
        return null
      }
      const count = entry && entry.lockedUntil === null ? entry.count + 1 : 1
      const lockedUntil = count >= maxAttempts ? now() + lockSeconds * 1000 : null

      // Re-inserting keeps the map ordered by last use, so the least recently used entry is dropped first.
      entries.delete(key)
      entries.set(key, { count, lockedUntil })
      if (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value!)
      }
      return { lockedNow: lockedUntil !== null }
    },
  }
}

export type LoginAttemptTracker = ReturnType<typeof createLoginAttemptTracker>
