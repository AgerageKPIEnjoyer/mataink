// The form of the public profile: rows of links, and what is wrong with them before anything is sent.
import { authorProfileSchema, CABINET_MESSAGES, MAX_SOCIAL_LINKS, toSocialLink } from '@mataink/shared'
import type { AuthorProfileInput, OwnProfileDto } from '@mataink/shared'

/** Rows shown even when they are empty (screen 4.17). */
export const MIN_LINK_ROWS = 2

export interface ProfileValues {
  bio: string
  links: string[]
}

export interface ProfileErrors {
  bio?: string
  /** About the links as a whole. */
  socialLinks?: string
  /** One entry per row; undefined for a good one. */
  rows?: (string | undefined)[]
}

export const profileValues = ({ bio, socialLinks }: OwnProfileDto): ProfileValues => ({
  bio,
  links: [...socialLinks, ...Array<string>(Math.max(0, MIN_LINK_ROWS - socialLinks.length)).fill('')],
})

export const canAddLink = (values: ProfileValues): boolean => values.links.length < MAX_SOCIAL_LINKS

/** The same rules as on the server; a wrong address is pointed at in its own row. */
export function checkProfile(
  values: ProfileValues,
): { ok: true; input: AuthorProfileInput } | { ok: false; errors: ProfileErrors } {
  const input = { bio: values.bio, socialLinks: values.links }
  const rows = values.links.map((link) =>
    link.trim() === '' || toSocialLink(link.trim()) ? undefined : CABINET_MESSAGES.linkInvalid,
  )
  const parsed = authorProfileSchema.safeParse(input)
  if (parsed.success) return { ok: true, input }

  const errors: ProfileErrors = {}
  for (const issue of parsed.error.issues) {
    if (issue.path[0] === 'bio') errors.bio ??= issue.message
    else errors.socialLinks ??= issue.message
  }
  if (rows.some(Boolean)) {
    errors.rows = rows
    delete errors.socialLinks
  }
  return { ok: false, errors }
}
