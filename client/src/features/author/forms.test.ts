import { describe, expect, it } from 'vitest'
import { CONTENT_MESSAGES, publishAtLimit } from '@mataink/shared'
import { emptyEpisode, isoToLocal, localToIso, parsePrice, publishAtMaxLocal, toEpisodeRequest, validateEpisode } from './episodeForm.ts'
import { canAddCredit, emptyProject, toggleGenre, validateCover, validateProject } from './projectForm.ts'
import type { ProjectValues } from './projectForm.ts'

const project = (overrides: Partial<ProjectValues> = {}): ProjectValues => ({
  title: 'Ascend of Titanblade',
  synopsis: 'Annotation',
  genreIds: [1, 3],
  credits: [{ name: 'Rebecca Wilson', role: 'Сценарист' }],
  ...overrides,
})

describe('genres', () => {
  it('adds and removes, at most three', () => {
    expect(toggleGenre([], 2)).toEqual([2])
    expect(toggleGenre([2, 5], 2)).toEqual([5])
    expect(toggleGenre([1, 2, 3], 4)).toEqual([1, 2, 3])
    expect(toggleGenre([1, 2, 3], 3)).toEqual([1, 2])
  })
})

describe('the project form', () => {
  it('starts with one empty author row and passes once it is filled', () => {
    expect(emptyProject().credits).toHaveLength(1)
    expect(validateProject(project()).fields).not.toBeNull()
  })

  it('may have an empty annotation in a draft', () => {
    expect(validateProject(project({ synopsis: '' })).errors).toEqual({})
  })

  it.each([
    ['title', { title: 'Hero 😀' }],
    ['title', { title: ' ' }],
    ['title', { title: 'x'.repeat(101) }],
    ['synopsis', { synopsis: 'x'.repeat(2001) }],
    ['synopsis', { synopsis: 'a < b' }],
    ['genreIds', { genreIds: [] }],
    ['genreIds', { genreIds: [1, 2, 3, 4] }],
    ['credits', { credits: [] }],
    ['credits', { credits: [{ name: '', role: 'Художник' }] }],
    ['credits', { credits: [{ name: 'A', role: '' }] }],
  ])('points at %s', (field, overrides) => {
    const { errors, fields } = validateProject(project(overrides))
    expect(fields).toBeNull()
    expect(errors).toHaveProperty(field)
  })

  it('drops an empty author row instead of complaining about it', () => {
    const { errors, fields } = validateProject(
      project({ credits: [{ name: 'A. Writer', role: 'Автор' }, { name: '  ', role: 'Художник' }] }),
    )
    expect(errors).toEqual({})
    expect(fields?.credits).toHaveLength(1)
  })

  it('allows 20 authors and no more', () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `P${i}`, role: 'Автор' }))
    expect(canAddCredit(many(19))).toBe(true)
    expect(canAddCredit(many(20))).toBe(false)
    expect(validateProject(project({ credits: many(21) })).errors.credits).toBeDefined()
  })

  it('gives the messages in Ukrainian', () => {
    expect(validateProject(project({ title: '' })).errors.title).toMatch(/[А-Яа-я]/)
  })
})

describe('the cover', () => {
  it('accepts JPG, PNG and WebP up to 5 MB', () => {
    for (const name of ['c.jpg', 'c.JPEG', 'c.png', 'c.webp']) expect(validateCover({ name, size: 5 * 1024 * 1024 })).toBeNull()
  })

  it('refuses other types, empty files and files over 5 MB', () => {
    expect(validateCover({ name: 'c.gif', size: 10 })).not.toBeNull()
    expect(validateCover({ name: 'c', size: 10 })).not.toBeNull()
    expect(validateCover({ name: 'c.png', size: 0 })).not.toBeNull()
    expect(validateCover({ name: 'c.png', size: 5 * 1024 * 1024 + 1 })).toContain('5 МБ')
  })
})

describe('the episode form', () => {
  it('accepts a free episode and ignores the price that was typed before the switch', () => {
    const values = { ...emptyEpisode(), title: 'Пролог', price: '40' }
    expect(toEpisodeRequest(values)).toMatchObject({ accessType: 'free', price: null })
    expect(validateEpisode(values).errors).toEqual({})
  })

  it('wants a whole price from 1 to 100 for a paid episode', () => {
    const paid = (price: string) => validateEpisode({ ...emptyEpisode(), title: 'A', accessType: 'paid', price })
    expect(paid('1').errors).toEqual({})
    expect(paid('100').errors).toEqual({})
    for (const bad of ['', '0', '101', '1.5', '-3', 'abc', '1e2']) {
      expect(paid(bad).errors.price, bad).toBeDefined()
    }
  })

  it('parses a price', () => {
    expect(parsePrice(' 25 ')).toBe(25)
    expect(parsePrice('')).toBeNull()
    expect(parsePrice('2x')).toBeNaN()
  })

  it('checks the title like the server does', () => {
    expect(validateEpisode({ ...emptyEpisode(), title: '' }).errors.title).toBeDefined()
    expect(validateEpisode({ ...emptyEpisode(), title: 'Хід 🔥' }).errors.title).toBeDefined()
  })

  it('points out a date in the past', () => {
    const local = (offsetMs: number) => isoToLocal(new Date(Date.now() + offsetMs).toISOString())
    const check = (publishAt: string) => validateEpisode({ ...emptyEpisode(), title: 'A', publishAt })
    expect(check(local(-3_600_000)).errors.publishAt).toBeDefined()
    expect(check(local(3_600_000)).errors).toEqual({})
  })

  it('accepts a stored date in the past while it is unchanged', () => {
    const stored = '2020-01-01T10:00:00.000Z'
    const values = { ...emptyEpisode(), title: 'A', publishAt: isoToLocal(stored) }
    expect(validateEpisode(values, { storedPublishAt: stored }).errors).toEqual({})
    expect(validateEpisode(values, { storedPublishAt: null }).errors.publishAt).toBe(CONTENT_MESSAGES.publishAtPast)
    expect(validateEpisode(values, { storedPublishAt: '2020-01-02T10:00:00.000Z' }).errors.publishAt).toBe(
      CONTENT_MESSAGES.publishAtPast,
    )
  })

  it('sends the stored date exactly as it is when the field was not touched (seconds survive the minute-wide field)', () => {
    const stored = '2020-01-01T10:00:17.421Z'
    const values = { ...emptyEpisode(), title: 'A', publishAt: isoToLocal(stored) }
    const { errors, request } = validateEpisode(values, { storedPublishAt: stored })
    expect(errors).toEqual({})
    expect(request?.publishAt).toBe(stored)
  })

  describe('the limit of six calendar months', () => {
    const NOW = Date.parse('2026-12-09T10:00:00.000Z')
    const MINUTE = 60_000
    const limit = publishAtLimit(NOW)
    const check = (iso: string) => validateEpisode({ ...emptyEpisode(), title: 'A', publishAt: isoToLocal(iso) }, { now: NOW })

    it('is the same calendar day six months ahead', () => {
      expect(new Date(limit).toISOString()).toBe('2027-06-09T10:00:00.000Z')
    })

    it('accepts a date just inside the limit', () => {
      expect(check(new Date(limit - 60 * MINUTE).toISOString()).errors).toEqual({})
      expect(check(new Date(NOW + 60 * MINUTE).toISOString()).errors).toEqual({})
    })

    it('refuses a date just outside the limit, with the Ukrainian message', () => {
      const { errors, request } = check(new Date(limit + 60 * MINUTE).toISOString())
      expect(errors.publishAt).toBe(CONTENT_MESSAGES.publishAtTooFar)
      expect(errors.publishAt).toMatch(/6 місяців/)
      expect(request).toBeNull()
    })

    it('refuses the year 5203 and a typed year that cannot be a date', () => {
      expect(check('5203-01-01T10:00:00.000Z').errors.publishAt).toBe(CONTENT_MESSAGES.publishAtTooFar)
      expect(validateEpisode({ ...emptyEpisode(), title: 'A', publishAt: '5203-01-01T10:00' }, { now: NOW }).errors.publishAt).toBe(
        CONTENT_MESSAGES.publishAtTooFar,
      )
      expect(validateEpisode({ ...emptyEpisode(), title: 'A', publishAt: '275760-09-13T00:00' }, { now: NOW }).errors.publishAt).toBe(
        CONTENT_MESSAGES.publishAtInvalid,
      )
    })

    it('does not hold a stored date beyond the limit against an unchanged field, but refuses a changed one', () => {
      const stored = '2031-03-01T00:00:00.000Z'
      const same = { ...emptyEpisode(), title: 'A', publishAt: isoToLocal(stored) }
      expect(validateEpisode(same, { storedPublishAt: stored, now: NOW }).errors).toEqual({})
      const moved = { ...same, publishAt: isoToLocal('2031-03-02T00:00:00.000Z') }
      expect(validateEpisode(moved, { storedPublishAt: stored, now: NOW }).errors.publishAt).toBe(CONTENT_MESSAGES.publishAtTooFar)
    })

    it('offers the same limit to the date picker', () => {
      expect(publishAtMaxLocal(NOW)).toBe(isoToLocal('2027-06-09T10:00:00.000Z'))
    })
  })

  describe('an approved or published episode (only the price can change)', () => {
    // The date has passed since it was typed, and it has seconds: the field shows only the minute.
    const stored = '2020-01-01T10:00:17.421Z'
    const published = { ...emptyEpisode(), title: 'Old title', accessType: 'paid' as const, price: '25', publishAt: isoToLocal(stored) }

    it('accepts a new price and does not look at the date', () => {
      const { errors, request } = validateEpisode(published, { storedPublishAt: stored, priceOnly: true })
      expect(errors).toEqual({})
      expect(request).toMatchObject({ accessType: 'paid', price: 25, publishAt: stored })
    })

    it('does not look at the date even when the field text has drifted from the stored value', () => {
      const drifted = { ...published, publishAt: '2020-01-01T10:00' }
      expect(validateEpisode(drifted, { storedPublishAt: '2020-01-01T10:00:59.000Z', priceOnly: true }).errors).toEqual({})
      expect(validateEpisode({ ...published, publishAt: 'garbage' }, { storedPublishAt: stored, priceOnly: true }).errors).toEqual({})
    })

    it('does not look at the title either', () => {
      expect(validateEpisode({ ...published, title: '' }, { storedPublishAt: stored, priceOnly: true }).errors).toEqual({})
    })

    it('still checks the price', () => {
      for (const price of ['', '0', '101', '1.5', 'x']) {
        const { errors, request } = validateEpisode({ ...published, price }, { storedPublishAt: stored, priceOnly: true })
        expect(errors.price, price).toBeDefined()
        expect(request).toBeNull()
      }
      expect(validateEpisode({ ...published, accessType: 'free', price: '' }, { storedPublishAt: stored, priceOnly: true }).errors).toEqual({})
    })

    it('does not refuse an approved episode whose date has just passed', () => {
      const justPassed = new Date(Date.now() - 30_000).toISOString()
      const values = { ...published, publishAt: isoToLocal(justPassed) }
      expect(validateEpisode(values, { storedPublishAt: justPassed, priceOnly: true }).errors).toEqual({})
    })
  })

  it('refuses a CHANGED date in the past while the stored one is accepted unchanged (a draft)', () => {
    const stored = '2020-01-01T10:00:00.000Z'
    const changed = { ...emptyEpisode(), title: 'A', publishAt: isoToLocal('2020-02-02T10:00:00.000Z') }
    expect(validateEpisode(changed, { storedPublishAt: stored }).errors.publishAt).toBe(CONTENT_MESSAGES.publishAtPast)
  })

  it('keeps the date through the round trip between the field and the request', () => {
    const iso = '2031-05-17T09:45:00.000Z'
    expect(localToIso(isoToLocal(iso))).toBe(iso)
    expect(isoToLocal(null)).toBe('')
    expect(localToIso('')).toBeNull()
    expect(localToIso('not a date')).toBeNull()
  })

  it('reports a date that cannot be read', () => {
    expect(validateEpisode({ ...emptyEpisode(), title: 'A', publishAt: 'soon' }).errors.publishAt).toBeDefined()
  })
})
