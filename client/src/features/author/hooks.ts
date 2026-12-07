import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { getAuthorComic, getAuthorComics, getAuthorEpisode, uploadArchive, uploadPage } from '../../api/authorApi.ts'
import { ApiError, GENERIC_ERROR_MESSAGE } from '../../api/http.ts'
import { UploadCancelled } from '../../api/upload.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { useResource } from '../useResource.ts'
import type { Resource } from '../useResource.ts'
import { emptyQueue, hasPendingArchive, isBusy, nextToStart, planAdd, queueReducer } from './uploadQueue.ts'
import type { RejectedFile } from './uploadQueue.ts'

export function useAuthorComics() {
  const session = useSessionKey()
  return useResource(getAuthorComics, `author-comics:${session.key}`, session.ready)
}

export function useAuthorComic(comicId: number) {
  const session = useSessionKey()
  return useResource(() => getAuthorComic(comicId), `author-comic:${comicId}:${session.key}`, session.ready)
}

export function useAuthorEpisode(episodeId: number) {
  const session = useSessionKey()
  return useResource(() => getAuthorEpisode(episodeId), `author-episode:${episodeId}:${session.key}`, session.ready)
}

/** A readable message for anything a request can throw. */
export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : GENERIC_ERROR_MESSAGE

/**
 * Sends the files of an episode one by one and tells `onSettled` when the queue has gone quiet after uploading
 * something, so the page can load the new pages once instead of after each file.
 */
export function useUploadQueue(episodeId: number | null, onSettled: () => void) {
  const [state, dispatch] = useReducer(queueReducer, emptyQueue)
  const [rejected, setRejected] = useState<RejectedFile[]>([])
  const files = useRef(new Map<number, File>())
  const controllers = useRef(new Map<number, AbortController>())
  const lastId = useRef(0)
  const uploadedSomething = useRef(false)
  const settled = useRef(onSettled)
  useEffect(() => {
    settled.current = onSettled
  })

  const pendingArchive = hasPendingArchive(state)
  const addFiles = useCallback(
    (list: File[]) => {
      const plan = planAdd(list, { hasPendingArchive: pendingArchive })
      setRejected(plan.rejected)
      if (plan.accepted.length === 0) return
      const added = plan.accepted.map((file) => {
        lastId.current += 1
        files.current.set(lastId.current, file.source)
        return { id: lastId.current, name: file.name, size: file.size, kind: file.kind }
      })
      dispatch({ type: 'add', files: added })
    },
    [pendingArchive],
  )

  const next = episodeId === null ? null : nextToStart(state)
  useEffect(() => {
    if (!next || episodeId === null || controllers.current.has(next.id)) return
    const file = files.current.get(next.id)
    if (!file) return
    const controller = new AbortController()
    controllers.current.set(next.id, controller)
    dispatch({ type: 'start', id: next.id })
    const send = next.kind === 'archive' ? uploadArchive : uploadPage
    send(episodeId, file, {
      signal: controller.signal,
      onProgress: (fraction) => dispatch({ type: 'progress', id: next.id, fraction }),
    })
      .then(() => {
        uploadedSomething.current = true
        dispatch({ type: 'succeeded', id: next.id })
      })
      .catch((error: unknown) => {
        // A file that the author cancelled is already marked as cancelled.
        if (!(error instanceof UploadCancelled)) dispatch({ type: 'failed', id: next.id, message: messageOf(error) })
      })
      .finally(() => controllers.current.delete(next.id))
  }, [next, episodeId])

  const busy = isBusy(state)
  useEffect(() => {
    if (!busy && uploadedSomething.current) {
      uploadedSomething.current = false
      settled.current()
    }
  }, [busy])

  useEffect(() => {
    const running = controllers.current
    return () => running.forEach((controller) => controller.abort())
  }, [])

  return {
    state,
    rejected,
    addFiles,
    retry: (id: number) => dispatch({ type: 'retry', id }),
    skip: (id: number) => dispatch({ type: 'skip', id }),
    cancel: (id: number) => {
      controllers.current.get(id)?.abort()
      dispatch({ type: 'cancel', id })
    },
    cancelRest: () => {
      controllers.current.forEach((controller) => controller.abort())
      dispatch({ type: 'cancelRest' })
    },
    clearFinished: () => dispatch({ type: 'clearFinished' }),
  }
}

/**
 * Keeps showing the last answer while the same request is repeated (after an upload, a save), so a form is not
 * thrown away and rebuilt on every reload. A different `key` starts from scratch; a failed reload is shown.
 */
export function useKeptResource<T>(resource: Resource<T>, key: string): Resource<T> {
  const [kept, setKept] = useState<{ key: string; data: T; reload: () => void } | null>(null)
  if (resource.status === 'success' && (kept?.key !== key || kept.data !== resource.data)) {
    setKept({ key, data: resource.data, reload: resource.reload })
  }
  if (resource.status === 'loading' && kept?.key === key) {
    return { status: 'success', data: kept.data, reload: kept.reload }
  }
  return resource
}
