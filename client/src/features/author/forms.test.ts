import { describe, expect, it } from 'vitest'
import { emptyEpisode, isoToLocal, localToIso, parsePrice, toEpisodeRequest, validateEpisode } from './episodeForm.ts'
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
    expect(validateEpisode(values, stored).errors).toEqual({})
    expect(validateEpisode(values, null).errors.publishAt).toBeDefined()
    expect(validateEpisode(values, '2020-01-02T10:00:00.000Z').errors.publishAt).toBeDefined()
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
