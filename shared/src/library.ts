// The reader's library (ТЗ 4.1.3-05, 4.1.2-09): query validation and response shapes used by the API and the client.
// The list itself has the shape of the catalog (ComicListResponse).
import * as z from 'zod'
import { pageSchema } from './catalog.js'
import type { PageInfo } from './catalog.js'

export const LIBRARY_PAGE_SIZE = 10

export const libraryQuerySchema = z.object({ page: pageSchema })

/**
 * What the comic page offers for the library:
 * - 'added': the signed-in reader keeps the comic, also when it has been hidden since;
 * - 'not_added': everything else, guests and moderators included. A guest is shown the button (it leads to the login);
 *   the client hides it from a moderator, who is not a reader;
 * - 'unavailable': only a hidden comic that is not in the signed-in reader's library. There is nothing to press.
 */
export type LibraryState = 'added' | 'not_added' | 'unavailable'

/** The answer of adding and of removing: whether the comic is in the library now. */
export interface LibraryStateResponse {
  inLibrary: boolean
}

/** An episode the reader bought (ТЗ 4.1.2-09). It stays here, and readable, after the author hides it or its comic. */
export interface PurchasedEpisodeDto {
  comicId: number
  comicTitle: string
  number: number
  title: string
  previewUrl: string | null
  /** ISO time. */
  purchasedAt: string
}

/** The latest purchase first, LIBRARY_PAGE_SIZE per page. */
export interface PurchaseListResponse extends PageInfo {
  items: PurchasedEpisodeDto[]
}
