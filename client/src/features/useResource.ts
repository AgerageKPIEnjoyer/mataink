import { useEffect, useRef, useState } from 'react'
import { ApiError, GENERIC_ERROR_MESSAGE } from '../api/http.ts'

type Settled<T> = { request: string; ok: true; value: T } | { request: string; ok: false; error: ApiError }

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; error: ApiError; retry: () => void }
  | { status: 'success'; data: T; reload: () => void }

const toApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, 'NETWORK_ERROR', GENERIC_ERROR_MESSAGE)

/**
 * Loads data when `key` changes (and again after reload/retry). While waiting, and while `enabled` is false, the
 * state is "loading". The state is worked out from which request the stored answer belongs to, so a stale answer
 * of an earlier request is never shown.
 */
export function useResource<T>(load: () => Promise<T>, key: string, enabled = true): Resource<T> {
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const request = `${key}#${attempt}`

  useEffect(() => {
    if (!enabled) return
    let active = true
    loader.current().then(
      (value) => {
        if (active) setSettled({ request, ok: true, value })
      },
      (error: unknown) => {
        if (active) setSettled({ request, ok: false, error: toApiError(error) })
      },
    )
    return () => {
      active = false
    }
  }, [request, enabled])

  const current = enabled && settled?.request === request ? settled : null
  const again = () => setAttempt((value) => value + 1)
  if (!current) return { status: 'loading' }
  return current.ok
    ? { status: 'success', data: current.value, reload: again }
    : { status: 'error', error: current.error, retry: again }
}
