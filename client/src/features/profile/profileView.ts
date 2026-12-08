// What the profile page shows to whom (ТЗ 4.1.1-07).
import type { UserDto } from '@mataink/shared'

export type RoleBadge = 'ЧИТАЧ' | 'АВТОР' | 'МОДЕРАТОР'

export interface ProfileView {
  /** The highest active role. */
  badge: RoleBadge
  balance: boolean
  library: boolean
  history: boolean
  becomeAuthor: boolean
  authorCabinet: boolean
  moderationQueue: boolean
}

export function profileView({ role, isAuthor }: Pick<UserDto, 'role' | 'isAuthor'>): ProfileView {
  // A moderator is not a reader: no balance, library or operations (ТЗ 4.1.2-23).
  const reader = role === 'reader'
  return {
    badge: !reader ? 'МОДЕРАТОР' : isAuthor ? 'АВТОР' : 'ЧИТАЧ',
    balance: reader,
    library: reader,
    history: reader,
    becomeAuthor: reader && !isAuthor,
    authorCabinet: reader && isAuthor,
    moderationQueue: !reader,
  }
}

/** «січень 2024» for «Учасник із». The time zone can be fixed (tests); by default it is the user's own. */
export function memberSinceLabel(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('uk-UA', { month: 'long', year: 'numeric', timeZone })
    .format(new Date(iso))
    .replace(/\s*р\.$/, '')
}
