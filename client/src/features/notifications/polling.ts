// When to ask the server for the unread count again.
export const POLL_INTERVAL_MS = 60_000
/**
 * Without any input for this long the polling stops: every request renews the session, so a tab left open on a screen
 * would otherwise keep its user signed in for ever.
 */
export const IDLE_LIMIT_MS = 30 * 60_000

export interface PollingSituation {
  signedIn: boolean
  /** The tab is on screen, not in the background. */
  visible: boolean
  /** Time since the last mouse, key, scroll or touch input. */
  idleMs: number
}

export const shouldPoll = ({ signedIn, visible, idleMs }: PollingSituation): boolean =>
  signedIn && visible && idleMs < IDLE_LIMIT_MS

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const

export interface Surroundings {
  window: EventTarget
  document: EventTarget & { visibilityState: DocumentVisibilityState }
  now?: () => number
}

/**
 * Calls `refresh` every minute while the signed-in user is there, when the tab or window is returned to, and on the
 * first input after an idle pause. Returns the function that stops it all; call it when the user signs out.
 */
export function watchForNews(refresh: () => void, { window, document, now = Date.now }: Surroundings): () => void {
  let lastInput = now()
  const visible = () => document.visibilityState === 'visible'
  const idleMs = () => now() - lastInput

  const onInput = () => {
    const wasIdle = idleMs() >= IDLE_LIMIT_MS
    lastInput = now()
    if (wasIdle && visible()) refresh()
  }
  const onReturn = () => {
    if (visible()) refresh()
  }
  const timer = setInterval(() => {
    if (shouldPoll({ signedIn: true, visible: visible(), idleMs: idleMs() })) refresh()
  }, POLL_INTERVAL_MS)

  // Captured, because scrolling inside an element does not reach the window otherwise.
  const options = { capture: true, passive: true }
  for (const event of INPUT_EVENTS) window.addEventListener(event, onInput, options)
  window.addEventListener('focus', onReturn)
  document.addEventListener('visibilitychange', onReturn)

  return () => {
    clearInterval(timer)
    for (const event of INPUT_EVENTS) window.removeEventListener(event, onInput, options)
    window.removeEventListener('focus', onReturn)
    document.removeEventListener('visibilitychange', onReturn)
  }
}
