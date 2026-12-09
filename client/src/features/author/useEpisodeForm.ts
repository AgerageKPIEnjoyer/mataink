import { useState } from 'react'
import type { AuthorEpisodeDetail } from '@mataink/shared'
import { createEpisode, patchEpisode, submitEpisode } from '../../api/authorApi.ts'
import { ApiError } from '../../api/http.ts'
import { useNotifications } from '../notifications/notificationsContext.ts'
import { emptyEpisode, isoToLocal, validateEpisode } from './episodeForm.ts'
import type { EpisodeErrors, EpisodeValues } from './episodeForm.ts'
import { messageOf } from './hooks.ts'

const initialOf = (episode: AuthorEpisodeDetail): EpisodeValues => ({
  title: episode.title,
  accessType: episode.access,
  price: episode.price === null ? '' : String(episode.price),
  publishAt: isoToLocal(episode.publishAt),
})

function fromServer(error: unknown): EpisodeErrors {
  const result: EpisodeErrors = {}
  if (error instanceof ApiError && error.fields) {
    const { title, price, publishAt, accessType } = error.fields
    if (title) result.title = title
    if (price) result.price = price
    if (publishAt) result.publishAt = publishAt
    if (accessType) result.accessType = accessType
  }
  return result
}

/** State and actions of the episode form (screen 4.10). `episode` is null until the draft has been saved. */
export function useEpisodeForm(comicId: number, episode: AuthorEpisodeDetail | null) {
  const [values, setValues] = useState(episode ? initialOf(episode) : emptyEpisode())
  const [errors, setErrors] = useState<EpisodeErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'saving' | 'submitting' | null>(null)
  const [saved, setSaved] = useState(false)
  const { refresh: refreshNotifications } = useNotifications()

  const edit = (change: Partial<EpisodeValues>) => {
    setValues((current) => ({ ...current, ...change }))
    setSaved(false)
  }
  const mode = episode?.editMode ?? 'full'

  /** Validates and saves. Returns the id of the episode, or null when something must be fixed first. */
  async function save(): Promise<number | null> {
    const { errors: found, request } = validateEpisode(values, {
      storedPublishAt: episode?.publishAt ?? null,
      priceOnly: mode === 'price_only',
    })
    setErrors(found)
    setFormError(null)
    if (!request) return null
    try {
      if (!episode) {
        return (await createEpisode(comicId, request)).id
      }
      // Once an episode has been approved only its price can change (it applies at once, without moderation).
      await patchEpisode(
        episode.id,
        mode === 'price_only' ? { accessType: request.accessType, price: request.price } : request,
      )
      return episode.id
    } catch (error) {
      const fromApi = fromServer(error)
      setErrors(fromApi)
      setFormError(Object.keys(fromApi).length > 0 ? 'Перевірте виділені поля' : messageOf(error))
      return null
    }
  }

  return {
    values,
    errors,
    formError,
    busy,
    saved,
    setTitle: (title: string) => edit({ title }),
    setAccess: (accessType: EpisodeValues['accessType']) => edit({ accessType }),
    setPrice: (price: string) => edit({ price }),
    setPublishAt: (publishAt: string) => edit({ publishAt }),
    /** «Зберегти чернетку». Returns the id of the episode when it was saved. */
    async saveDraft(): Promise<number | null> {
      setBusy('saving')
      try {
        const id = await save()
        setSaved(id !== null)
        return id
      } finally {
        setBusy(null)
      }
    },
    /** «Подати на модерацію»: saves the changes first, then submits. True when the episode is on moderation. */
    async submit(): Promise<boolean> {
      setBusy('submitting')
      try {
        const id = await save()
        if (id === null) return false
        await submitEpisode(id)
        refreshNotifications()
        return true
      } catch (error) {
        setFormError(messageOf(error))
        return false
      } finally {
        setBusy(null)
      }
    },
  }
}
