// The decisions of the library button and of the library page.
import type { LibraryState, PageInfo, UserRole } from '@mataink/shared'

/** 'login': a guest, who is sent to the login page first. */
export type LibraryButtonKind = 'add' | 'remove' | 'login' | 'hidden'

/** `role` is null for a guest. A moderator is not a reader and has no library (ТЗ 4.1.2-23). */
export function libraryButtonKind(state: LibraryState, role: UserRole | null): LibraryButtonKind {
  if (role === 'moderator' || state === 'unavailable') return 'hidden'
  if (role === null) return 'login'
  return state === 'added' ? 'remove' : 'add'
}

export type LibraryTab = 'saved' | 'purchases'

/** The tab named by the address; anything unknown is the first one. */
export const libraryTab = (search: URLSearchParams): LibraryTab =>
  search.get('tab') === 'purchases' ? 'purchases' : 'saved'

/**
 * The page to go to when the shown one has nothing although the library is not empty: the last entry of the page was
 * removed, or the address names a page past the end. Null when the page can stay.
 */
export function pageToFallBackTo(list: PageInfo & { items: unknown[] }): number | null {
  if (list.items.length > 0 || list.total === 0 || list.page <= 1) return null
  return Math.min(list.page - 1, list.totalPages)
}
