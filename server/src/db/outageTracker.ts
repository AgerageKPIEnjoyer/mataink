// Remembers whether the database is in trouble, so that its return is logged exactly once (ТЗ 4.5.2-02).
// Pure state, no timers and no I/O: the pool wiring in pool.ts feeds it.

export interface OutageTracker {
  /** The database failed: an error on a pooled connection, or no connection at startup. Repeating it changes nothing. */
  markFailed(): void
  /** A connection to the database works. True exactly once per outage, when it ends; false while all is well. */
  markWorking(): boolean
}

export function createOutageTracker(): OutageTracker {
  let failing = false
  return {
    markFailed() {
      failing = true
    },
    markWorking() {
      if (!failing) return false
      failing = false
      return true
    },
  }
}
