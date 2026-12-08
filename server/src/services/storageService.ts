// The only place that turns object keys from the database into links for the browser, and the only one that writes
// uploaded pictures to the storage: it checks every file by its content first and gives it a key of its own.
import { randomUUID } from 'node:crypto'
import {
  AVATAR_MAX_BYTES,
  COVER_MAX_BYTES,
  MEDIA_MESSAGES,
  PAGE_MAX_BYTES,
  PREVIEW_MAX_BYTES,
} from '@mataink/shared'
import type { ImageContentType } from '@mataink/shared'
import { AppError, invalidFileError, payloadTooLargeError } from '../errors.js'
import type { StorageClient } from '../integrations/storage/storageClient.js'
import { MAX_PRESIGN_TTL_SECONDS } from '../integrations/storage/storageClient.js'
import type { Logger } from '../logger.js'
import { openCbz, forbiddenEntryMessage } from './media/cbzReader.js'
import { inspectImage } from './media/imageInspector.js'

/** Links to episode pages live as long as the ТЗ allows (4.2.2-03). */
export const PAGE_URL_TTL_SECONDS = MAX_PRESIGN_TTL_SECONDS

/**
 * Covers, previews and avatars are signed as if the time were the start of a 5-minute window. Every request in the
 * window gets the same link, so browsers can reuse a cached image; the link still expires at most 15 minutes after
 * the window start.
 */
export const MEDIA_SIGNING_WINDOW_SECONDS = 5 * 60

const ABSOLUTE_URL = /^https?:\/\//i

export type ImageKind = 'cover' | 'preview' | 'page' | 'avatar'

const IMAGE_LIMITS: Record<ImageKind, { maxBytes: number; tooLarge: string }> = {
  cover: { maxBytes: COVER_MAX_BYTES, tooLarge: MEDIA_MESSAGES.coverTooLarge },
  preview: { maxBytes: PREVIEW_MAX_BYTES, tooLarge: MEDIA_MESSAGES.previewTooLarge },
  page: { maxBytes: PAGE_MAX_BYTES, tooLarge: MEDIA_MESSAGES.pageTooLarge },
  avatar: { maxBytes: AVATAR_MAX_BYTES, tooLarge: MEDIA_MESSAGES.avatarTooLarge },
}

export interface StoredImage {
  key: string
  contentType: ImageContentType
}

const silentLogger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined }

export interface StorageService {
  /** A key becomes a signed link; an absolute http(s) address is returned as it is; empty stays null. */
  resolveMediaUrl(keyOrUrl: string | null): Promise<string | null>
  /** Signed links for episode pages, in the order of the keys. */
  pageUrls(keys: string[]): Promise<string[]>
  /**
   * Checks a picture by its content (JPEG, PNG or WebP, size, width) and stores it under a new key inside `folder`.
   * The name the client gave to the file is never seen here.
   */
  uploadImage(kind: ImageKind, bytes: Buffer, folder: string): Promise<StoredImage>
  /**
   * Checks every page of a CBZ file on disk and stores them in the natural order of their names. All pages are
   * checked before the first one is stored; if storing fails halfway, the pages stored so far are removed again.
   * Returns the keys of the pages in page order.
   */
  uploadArchive(path: string, folder: string): Promise<StoredImage[]>
  /** Removes objects that nobody needs any more. Never throws: a failure is logged and the objects are left over. */
  deleteObjects(keys: string[], reason: string): Promise<void>
}

export function createStorageService(
  storage: StorageClient,
  now: () => number = Date.now,
  logger: Logger = silentLogger,
): StorageService {
  const newKey = (folder: string): string => `${folder}/${randomUUID()}`

  async function deleteObjects(keys: string[], reason: string): Promise<void> {
    if (keys.length === 0) return
    try {
      await storage.deleteObjects(keys)
    } catch {
      // The rows are already gone, so these objects are unreachable leftovers. Only the number is logged.
      logger.error('storage_cleanup_failed', { reason, objects: keys.length })
    }
  }

  /** A rule of one archive page, told with the number of the page. */
  const aboutPage = (error: unknown, position: number): unknown => {
    if (!(error instanceof AppError)) return error
    return error.code === 'UNSUPPORTED_FILE'
      ? invalidFileError(forbiddenEntryMessage(position))
      : invalidFileError(`Сторінка ${position}: ${error.message}`)
  }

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

    async uploadImage(kind, bytes, folder) {
      const limit = IMAGE_LIMITS[kind]
      if (bytes.length > limit.maxBytes) {
        throw payloadTooLargeError(limit.tooLarge)
      }
      const { contentType } = inspectImage(bytes)
      const key = newKey(folder)
      await storage.putObject(key, bytes, contentType)
      return { key, contentType }
    },

    async uploadArchive(path, folder) {
      const archive = await openCbz(path)
      const stored: StoredImage[] = []
      try {
        // Stage 1: every page is inflated and checked, and dropped again. Nothing is stored for a bad archive.
        const types: ImageContentType[] = []
        for await (const { page, bytes } of archive.readPages()) {
          try {
            types.push(inspectImage(bytes).contentType)
          } catch (error) {
            throw aboutPage(error, page.position)
          }
        }
        // Stage 2: the same pages are inflated once more, one at a time, and stored.
        for await (const { page, bytes } of archive.readPages()) {
          const key = newKey(folder)
          const contentType = types[page.position - 1]!
          await storage.putObject(key, bytes, contentType)
          stored.push({ key, contentType })
        }
        return stored
      } catch (error) {
        await deleteObjects(
          stored.map((image) => image.key),
          'archive_failed',
        )
        throw error
      } finally {
        archive.close()
      }
    },

    deleteObjects,
  }
}
