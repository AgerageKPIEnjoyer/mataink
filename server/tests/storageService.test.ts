// Link signing for covers, previews and pages. Signing is local arithmetic: no storage service is needed.
import { describe, expect, it } from 'vitest'
import { createStorageService, MEDIA_SIGNING_WINDOW_SECONDS } from '../src/services/storageService.js'
import { testStorage } from './testApp.js'

const WINDOW_MS = MEDIA_SIGNING_WINDOW_SECONDS * 1000
const params = (url: string | null) => new URL(url!).searchParams

describe('resolveMediaUrl', () => {
  it('keeps nothing and absolute addresses as they are', async () => {
    const service = createStorageService(testStorage)

    expect(await service.resolveMediaUrl(null)).toBeNull()
    expect(await service.resolveMediaUrl('')).toBeNull()
    expect(await service.resolveMediaUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png')
    expect(await service.resolveMediaUrl('HTTP://cdn.example.com/a.png')).toBe('HTTP://cdn.example.com/a.png')
  })

  it('signs a key, for at most 15 minutes', async () => {
    const url = await createStorageService(testStorage).resolveMediaUrl('covers/ascend')

    expect(new URL(url!).pathname).toMatch(/\/covers\/ascend$/)
    expect(Number(params(url).get('X-Amz-Expires'))).toBeLessThanOrEqual(900)
  })

  it('gives the same link for every request inside a 5-minute window, so browsers can cache it', async () => {
    const windowStart = Date.UTC(2026, 11, 1, 10, 5, 0)
    let now = windowStart + 1000
    const service = createStorageService(testStorage, () => now)

    const first = await service.resolveMediaUrl('covers/ascend')
    now = windowStart + WINDOW_MS - 1000
    const last = await service.resolveMediaUrl('covers/ascend')
    now = windowStart + WINDOW_MS + 1000
    const nextWindow = await service.resolveMediaUrl('covers/ascend')

    expect(last).toBe(first)
    expect(nextWindow).not.toBe(first)
    expect(params(first).get('X-Amz-Date')).toBe('20261201T100500Z')
    expect(params(nextWindow).get('X-Amz-Date')).toBe('20261201T101000Z')
  })

  it('never lets a link live longer than 15 minutes from the window start', async () => {
    const windowStart = Date.UTC(2026, 11, 1, 10, 5, 0)
    const url = await createStorageService(testStorage, () => windowStart + 299_000).resolveMediaUrl('covers/ascend')

    expect(params(url).get('X-Amz-Date')).toBe('20261201T100500Z')
    expect(Number(params(url).get('X-Amz-Expires'))).toBe(900)
  })
})

describe('pageUrls', () => {
  it('signs every key for 15 minutes, in order', async () => {
    const urls = await createStorageService(testStorage).pageUrls(['pages/1', 'pages/2', 'pages/3'])

    expect(urls.map((url) => new URL(url).pathname.split('/').pop())).toEqual(['1', '2', '3'])
    for (const url of urls) {
      expect(params(url).get('X-Amz-Expires')).toBe('900')
    }
  })

  it('returns an empty list for an episode without pages', async () => {
    expect(await createStorageService(testStorage).pageUrls([])).toEqual([])
  })
})
