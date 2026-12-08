import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationDto, UserDto } from '@mataink/shared'
import { decideRoute } from '../author/routeAccess.ts'
import { badgeText, bellLabel, formatDateTime, NOTIFICATION_TYPE_LABELS, withRead } from './notifications.ts'
import { IDLE_LIMIT_MS, POLL_INTERVAL_MS, shouldPoll, watchForNews } from './polling.ts'

describe('badgeText', () => {
  it.each([
    [0, null],
    [-1, null],
    [1, '1'],
    [9, '9'],
    [10, '9+'],
    [250, '9+'],
  ])('%i unread -> %s', (count, text) => {
    expect(badgeText(count)).toBe(text)
  })

  it('gives screen readers the exact number', () => {
    expect(bellLabel(0)).toBe('Сповіщення')
    expect(bellLabel(12)).toBe('Сповіщення, непрочитаних: 12')
  })
})

describe('the list', () => {
  const item = (id: number, isRead: boolean): NotificationDto => ({
    id,
    type: 'payment',
    message: 'm',
    isRead,
    createdAt: '2026-12-08T14:05:00.000Z',
  })

  it('shows what was read after loading as read, and leaves the rest', () => {
    const shown = withRead([item(1, false), item(2, false), item(3, true)], new Set([2]))

    expect(shown.map((entry) => entry.isRead)).toEqual([false, true, true])
  })

  it('names the types in Ukrainian and formats the time', () => {
    expect(NOTIFICATION_TYPE_LABELS).toEqual({ moderation: 'Модерація', payment: 'Оплата', new_episode: 'Новий епізод' })
    expect(formatDateTime('2026-12-08T14:05:00.000Z', 'UTC')).toBe('8 грудня 2026, 14:05')
  })

  it('is open to every signed-in account and not to a guest', () => {
    const user = { role: 'moderator', isAuthor: false } as UserDto
    expect(decideRoute({ status: 'authenticated', user }, 'signed-in')).toEqual({ kind: 'allow' })
    expect(decideRoute({ status: 'guest' }, 'signed-in')).toEqual({ kind: 'login' })
  })
})

describe('shouldPoll', () => {
  const there = { signedIn: true, visible: true, idleMs: 0 }

  it('polls for a signed-in user who has the tab in front', () => {
    expect(shouldPoll(there)).toBe(true)
  })

  it('does not poll for a guest or in a background tab', () => {
    expect(shouldPoll({ ...there, signedIn: false })).toBe(false)
    expect(shouldPoll({ ...there, visible: false })).toBe(false)
  })

  it('stops after 30 minutes without input', () => {
    expect(IDLE_LIMIT_MS).toBe(30 * 60 * 1000)
    expect(shouldPoll({ ...there, idleMs: IDLE_LIMIT_MS - 1 })).toBe(true)
    expect(shouldPoll({ ...there, idleMs: IDLE_LIMIT_MS })).toBe(false)
  })
})

describe('watchForNews', () => {
  let window: EventTarget
  let document: EventTarget & { visibilityState: DocumentVisibilityState }
  let refresh: ReturnType<typeof vi.fn<() => void>>
  let stop: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    window = new EventTarget()
    document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
    refresh = vi.fn<() => void>()
    stop = watchForNews(refresh, { window, document })
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
  })

  const minutes = (count: number) => vi.advanceTimersByTime(count * POLL_INTERVAL_MS)
  const input = (type = 'keydown') => window.dispatchEvent(new Event(type))
  const show = (state: DocumentVisibilityState) => {
    document.visibilityState = state
    document.dispatchEvent(new Event('visibilitychange'))
  }

  it('asks once a minute', () => {
    expect(refresh).not.toHaveBeenCalled()
    minutes(3)
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('asks nothing in a background tab, and at once when it is back', () => {
    show('hidden')
    minutes(5)
    window.dispatchEvent(new Event('focus'))
    expect(refresh).not.toHaveBeenCalled()

    show('visible')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('asks when the window gets the focus', () => {
    window.dispatchEvent(new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('goes quiet after 30 minutes without input', () => {
    minutes(90)
    // Minutes 1 to 29; at minute 30 the user counts as away.
    expect(refresh).toHaveBeenCalledTimes(29)
  })

  it.each(['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'])(
    'resumes on the next %s: at once, then every minute',
    (type) => {
      minutes(45)
      refresh.mockClear()

      input(type)
      expect(refresh).toHaveBeenCalledTimes(1)
      minutes(2)
      expect(refresh).toHaveBeenCalledTimes(3)
    },
  )

  it('keeps going while there is input, without extra requests', () => {
    for (let round = 0; round < 6; round += 1) {
      minutes(10)
      input()
      input('pointermove')
    }
    expect(refresh).toHaveBeenCalledTimes(60)
  })

  it('stops completely when told to (the user signed out)', () => {
    stop()
    minutes(3)
    show('visible')
    window.dispatchEvent(new Event('focus'))
    input()
    expect(refresh).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
