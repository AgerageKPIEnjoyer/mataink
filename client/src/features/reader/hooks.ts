import { useCallback, useEffect, useRef, useState } from 'react'
import type { EpisodeReadResponse } from '@mataink/shared'
import { getEpisode, recordView } from '../../api/readerApi.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { createLinkRefreshGate } from '../linkRefresh.ts'
import { useResource } from '../useResource.ts'
import { shouldCountView } from './readerState.ts'

/**
 * The episode to read. Page links expire after 15 minutes, so when an image fails to load the links are fetched
 * again once, without hiding the pages the reader is looking at. The retry button of a page uses `refreshLinks`.
 */
export function useEpisode(comicId: string, number: string) {
  const session = useSessionKey()
  const request = `${comicId}/${number}/${session.key}`
  const resource = useResource(() => getEpisode(comicId, number), request, session.ready)
  const [fresh, setFresh] = useState<{ request: string; episode: EpisodeReadResponse } | null>(null)
  const [shouldRefetch] = useState(createLinkRefreshGate)

  const refreshLinks = useCallback(async () => {
    try {
      setFresh({ request, episode: await getEpisode(comicId, number) })
    } catch {
      // The pages keep showing their error and the retry button.
    }
  }, [comicId, number, request])

  /** Called by every page that failed to load; only the first call per episode fetches. */
  const reportImageError = useCallback(() => {
    if (shouldRefetch(request)) void refreshLinks()
  }, [request, refreshLinks, shouldRefetch])

  /** Loads the episode again from scratch, e.g. after it was bought. A failure shows the usual retry. */
  const reload = () => {
    setFresh(null)
    if (resource.status === 'success') resource.reload()
  }

  const episode = fresh?.request === request ? fresh.episode : resource.status === 'success' ? resource.data : null
  return { resource, episode, reportImageError, refreshLinks, reload }
}

const viewedKey = (comicId: string, number: string) => `viewed:${comicId}:${number}`

/**
 * Tells the server that the episode was read. A guest is counted once per episode per browser session (the server
 * cannot tell guests apart); the server limits a signed-in reader to one view per 24 hours by itself.
 * Nothing is sent for a locked episode or for a moderator.
 */
export function useViewCounter(comicId: string, number: string, episode: EpisodeReadResponse | null) {
  const session = useSessionKey()
  const sent = useRef<string | null>(null)
  const shown = episode !== null && shouldCountView(episode, session.role)

  useEffect(() => {
    const key = `${comicId}/${number}/${session.key}`
    if (!shown || sent.current === key) return
    sent.current = key
    if (session.userId === null) {
      if (window.sessionStorage.getItem(viewedKey(comicId, number))) return
      window.sessionStorage.setItem(viewedKey(comicId, number), '1')
    }
    // A failed count is not worth bothering the reader.
    recordView(comicId, number).catch(() => undefined)
  }, [shown, comicId, number, session.key, session.userId])
}

/** Moves the progress bar with the scroll position of the page, without re-rendering the page on every scroll. */
export function useScrollProgress<T extends HTMLElement>() {
  const bar = useRef<T>(null)

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const element = bar.current
      if (!element) return
      const scrollable = document.documentElement.scrollHeight - window.innerHeight
      const progress = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0
      element.style.transform = `scaleX(${progress})`
      element.setAttribute('aria-valuenow', String(Math.round(progress * 100)))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    // The page grows as images load.
    const observer = new ResizeObserver(schedule)
    observer.observe(document.body)
    return () => {
      window.removeEventListener('scroll', schedule)
      observer.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  return bar
}
