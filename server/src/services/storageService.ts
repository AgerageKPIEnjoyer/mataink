// The only place that turns object keys from the database into links for the browser.
import type { StorageClient } from '../integrations/storage/storageClient.js'
import { MAX_PRESIGN_TTL_SECONDS } from '../integrations/storage/storageClient.js'

/** Links to episode pages live as long as the ТЗ allows (4.2.2-03). */
export const PAGE_URL_TTL_SECONDS = MAX_PRESIGN_TTL_SECONDS

/**
 * Covers, previews and avatars are signed as if the time were the start of a 5-minute window. Every request in the
 * window gets the same link, so browsers can reuse a cached image; the link still expires at most 15 minutes after
 * the window start.
 */
export const MEDIA_SIGNING_WINDOW_SECONDS = 5 * 60

const ABSOLUTE_URL = /^https?:\/\//i

export interface StorageService {
  /** A key becomes a signed link; an absolute http(s) address is returned as it is; empty stays null. */
  resolveMediaUrl(keyOrUrl: string | null): Promise<string | null>
  /** Signed links for episode pages, in the order of the keys. */
  pageUrls(keys: string[]): Promise<string[]>
}

export function createStorageService(storage: StorageClient, now: () => number = Date.now): StorageService {
  return {
    async resolveMediaUrl(keyOrUrl) {
      if (!keyOrUrl) {
        return null
      }
      if (ABSOLUTE_URL.test(keyOrUrl)) {
        return keyOrUrl
      }
      const windowMs = MEDIA_SIGNING_WINDOW_SECONDS * 1000
      const signingDate = new Date(Math.floor(now() / windowMs) * windowMs)
      return storage.presignGetUrl(keyOrUrl, MAX_PRESIGN_TTL_SECONDS, signingDate)
    },

    pageUrls(keys) {
      return Promise.all(keys.map((key) => storage.presignGetUrl(key, PAGE_URL_TTL_SECONDS)))
    },
  }
}
