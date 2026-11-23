// Role stored in `users.role`. "Author" is not a role: it is a reader with an `author_profile` row.
export const USER_ROLES = ['reader', 'moderator'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const EPISODE_STATUSES = [
  'draft',
  'on_moderation',
  'approved',
  'published',
  'returned',
  'rejected',
] as const
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number]

export const MODERATION_VERDICTS = ['approve', 'reject', 'return'] as const
export type ModerationVerdict = (typeof MODERATION_VERDICTS)[number]
