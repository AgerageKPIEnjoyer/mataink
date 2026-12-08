// Loading and saving of the cabinet sections besides «Мої комікси».
import { useState } from 'react'
import type { OwnProfileDto } from '@mataink/shared'
import { getAuthorFinance, getAuthorProfile, getAuthorStats, updateAuthorProfile } from '../../api/authorApi.ts'
import { ApiError } from '../../api/http.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { messageOf } from '../messageOf.ts'
import { useResource } from '../useResource.ts'
import { useKeptResource } from './hooks.ts'
import { canAddLink, checkProfile, profileValues } from './profileForm.ts'
import type { ProfileErrors, ProfileValues } from './profileForm.ts'
import { periodProblem } from './salesReport.ts'
import type { Period } from './salesReport.ts'

export function useAuthorStats() {
  const session = useSessionKey()
  return useResource(getAuthorStats, `author-stats:${session.key}`, session.ready)
}

/**
 * The report of the chosen period. The dates show what was typed, or what the server chose; a period that cannot be
 * asked for keeps the report of the last good one. The old table stays while the next one is on its way.
 */
export function useSalesReport() {
  const session = useSessionKey()
  const [typed, setTyped] = useState<Period | null>(null)
  const [asked, setAsked] = useState<Period>({ from: '', to: '' })
  const loaded = useResource(
    () => getAuthorFinance(asked),
    `author-finance:${asked.from}:${asked.to}:${session.key}`,
    session.ready,
  )
  const report = useKeptResource(loaded, `author-finance:${session.key}`)
  const answered = report.status === 'success' ? report.data : null
  const period: Period = typed ?? { from: answered?.from ?? '', to: answered?.to ?? '' }

  return {
    report,
    period,
    problem: periodProblem(period),
    choose(change: Partial<Period>) {
      const next = { ...period, ...change }
      setTyped(next)
      if (!periodProblem(next)) setAsked(next)
    },
  }
}

export function useOwnProfile() {
  const session = useSessionKey()
  return useResource(getAuthorProfile, `author-profile:${session.key}`, session.ready)
}

/** The profile form, filled once from the stored profile; after saving it shows what the server stored. */
export function useProfileForm(profile: OwnProfileDto) {
  const [values, setValues] = useState<ProfileValues>(() => profileValues(profile))
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  const change = (next: ProfileValues) => {
    setValues(next)
    setErrors({})
    setSaved(false)
  }

  return {
    values,
    errors,
    failure,
    saved,
    saving,
    canAddLink: canAddLink(values),
    setBio: (bio: string) => change({ ...values, bio }),
    setLink: (index: number, link: string) =>
      change({ ...values, links: values.links.map((old, at) => (at === index ? link : old)) }),
    addLink: () => change({ ...values, links: [...values.links, ''] }),
    async save() {
      const checked = checkProfile(values)
      setFailure(null)
      setSaved(false)
      if (!checked.ok) {
        setErrors(checked.errors)
        return
      }
      setSaving(true)
      try {
        setValues(profileValues(await updateAuthorProfile(checked.input)))
        setErrors({})
        setSaved(true)
      } catch (error) {
        const fields = error instanceof ApiError ? error.fields : undefined
        if (fields && (fields.bio || fields.socialLinks)) {
          setErrors({ bio: fields.bio, socialLinks: fields.socialLinks })
        } else {
          setFailure(messageOf(error))
        }
      } finally {
        setSaving(false)
      }
    },
  }
}
