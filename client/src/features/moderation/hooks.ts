import { useCallback, useState } from 'react'
import type { ModerationEpisodeDetail, ModerationVerdict, VerdictInput } from '@mataink/shared'
import { getModerationEpisode, getModerationQueue, postVerdict } from '../../api/moderationApi.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { createLinkRefreshGate } from '../linkRefresh.ts'
import { useNotifications } from '../notifications/notificationsContext.ts'
import { useResource } from '../useResource.ts'
import { checkVerdict, verdictDone } from './moderation.ts'
import type { VerdictErrors } from './moderation.ts'

export function useModerationQueue(page: number) {
  const session = useSessionKey()
  return useResource(() => getModerationQueue(page), `moderation-queue:${page}:${session.key}`, session.ready)
}

/**
 * The material under inspection. Its links expire after 15 minutes, so when a picture fails to load they are fetched
 * again once, without losing what the moderator has ticked and typed. The retry button uses `refreshLinks`.
 */
export function useInspection(episodeId: number) {
  const session = useSessionKey()
  const request = `moderation-episode:${episodeId}:${session.key}`
  const resource = useResource(() => getModerationEpisode(episodeId), request, session.ready)
  const [fresh, setFresh] = useState<{ request: string; detail: ModerationEpisodeDetail } | null>(null)
  const [shouldRefetch] = useState(createLinkRefreshGate)

  const refreshLinks = useCallback(async () => {
    try {
      setFresh({ request, detail: await getModerationEpisode(episodeId) })
    } catch {
      // The pictures keep showing their error and the retry button.
    }
  }, [episodeId, request])

  /** Called by every picture that failed to load. */
  const reportImageError = useCallback(() => {
    if (shouldRefetch(request)) void refreshLinks()
  }, [request, refreshLinks, shouldRefetch])

  const detail = fresh?.request === request ? fresh.detail : resource.status === 'success' ? resource.data : null
  return { resource, detail, reportImageError, refreshLinks }
}

/**
 * The verdict form: the choice, the comment, and the two steps (check, then confirm). `onDone` receives the message
 * to show in the queue.
 */
export function useVerdictForm(detail: ModerationEpisodeDetail, onDone: (message: string) => void) {
  const [verdict, setVerdict] = useState<ModerationVerdict | null>(null)
  const [comment, setComment] = useState('')
  const [errors, setErrors] = useState<VerdictErrors>({})
  const [pending, setPending] = useState<VerdictInput | null>(null)
  const { refresh: refreshNotifications } = useNotifications()

  return {
    verdict,
    comment,
    errors,
    /** The checked verdict that waits for the confirmation. */
    pending,
    choose(next: ModerationVerdict) {
      setVerdict(next)
      setErrors({})
    },
    type(next: string) {
      setComment(next)
      setErrors((current) => ({ ...current, comment: undefined }))
    },
    review() {
      const checked = checkVerdict(verdict, comment)
      if (checked.ok) setPending(checked.input)
      else setErrors(checked.errors)
    },
    dismiss: () => setPending(null),
    /** Rejects with the reason from the server; the confirmation window shows it. */
    async confirm() {
      if (!pending) return
      const { status } = await postVerdict(detail.episodeId, pending)
      refreshNotifications()
      onDone(verdictDone(status, detail.comic.title, detail.number))
    },
  }
}
