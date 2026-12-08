import { describe, expect, it } from 'vitest'
import { createLinkRefreshGate } from './linkRefresh.ts'

describe('a picture that fails to load', () => {
  it('makes the links be fetched again the first time only, however many pictures fail', () => {
    const shouldRefetch = createLinkRefreshGate()

    expect(['cover', 'page 1', 'page 2'].map(() => shouldRefetch('episode:5:user:1'))).toEqual([true, false, false])
    // Also after the fresh links are shown and one of them fails: no loop.
    expect(shouldRefetch('episode:5:user:1')).toBe(false)
  })

  it('may fetch again for another episode, or for another session', () => {
    const shouldRefetch = createLinkRefreshGate()
    shouldRefetch('episode:5:user:1')

    expect(shouldRefetch('episode:6:user:1')).toBe(true)
    expect(shouldRefetch('episode:6:user:2')).toBe(true)
  })

  it('is decided for each page on its own', () => {
    const first = createLinkRefreshGate()
    const second = createLinkRefreshGate()
    first('episode:5')

    expect(second('episode:5')).toBe(true)
  })
})
