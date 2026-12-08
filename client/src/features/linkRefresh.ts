// Picture links are signed for 15 minutes. What happens when a picture fails to load, in the reading mode and in the
// inspection mode.

/**
 * Answers whether this failed picture should make the data be fetched again with fresh links. Only the first failure
 * of a request does: the other pictures fail for the same reason, and a picture that is really missing must not make
 * the page fetch for ever. `request` names what is shown and to whom; the retry button of a picture fetches anyway.
 */
export function createLinkRefreshGate(): (request: string) => boolean {
  let claimed: string | null = null
  return (request) => {
    if (claimed === request) return false
    claimed = request
    return true
  }
}
