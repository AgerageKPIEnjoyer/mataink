// Rules that the client and the server share: they live in @mataink/shared and are tested once, here.
import { describe, expect, it } from 'vitest'
import {
  checkEpisodeAccess,
  comicFieldsSchema,
  episodeFieldsSchema,
  isAllowedSynopsisText,
  isAllowedTitleText,
  isPublishAtInPast,
  naturalCompare,
  normalizeText,
  parseSocialLinks,
  sortNaturally,
} from '@mataink/shared'

describe('title and annotation characters', () => {
  it.each(['Ascend of Titanblade', 'Пролог: Пробудження', "Дім Д'Арка", 'Том №2 C++', 'Що? Де! Коли…', '«Цитата» — "quote"'])(
    'accepts %s',
    (text) => expect(isAllowedTitleText(text)).toBe(true),
  )

  it.each(['Hero 😀', 'Ёлка', 'a<b', '日本語', 'tab\there', 'line\nbreak', '‮evil', 'zero​width'])(
    'rejects %j in a title',
    (text) => expect(isAllowedTitleText(text)).toBe(false),
  )

  it('lets an annotation have line breaks, but not control characters', () => {
    expect(isAllowedSynopsisText('First paragraph.\n\nSecond one.')).toBe(true)
    expect(isAllowedSynopsisText('bell\u0007')).toBe(false)
  })

  it('normalises line endings and composed letters before it counts', () => {
    expect(normalizeText('a\r\nb')).toBe('a\nb')
    expect(normalizeText('й')).toBe('й')
  })
})

describe('the project form', () => {
  const valid = { title: 'T', synopsis: '', genreIds: [1], credits: [{ name: 'A', role: 'Художник' }] }

  it('trims the title and accepts an empty annotation', () => {
    const parsed = comicFieldsSchema.parse({ ...valid, title: '  Назва  ' })
    expect(parsed.title).toBe('Назва')
    expect(parsed.synopsis).toBe('')
  })

  it('counts the limits in characters, not bytes', () => {
    expect(comicFieldsSchema.safeParse({ ...valid, title: 'ї'.repeat(100) }).success).toBe(true)
    expect(comicFieldsSchema.safeParse({ ...valid, title: 'ї'.repeat(101) }).success).toBe(false)
    expect(comicFieldsSchema.safeParse({ ...valid, synopsis: 'ї'.repeat(2000) }).success).toBe(true)
    expect(comicFieldsSchema.safeParse({ ...valid, synopsis: 'ї'.repeat(2001) }).success).toBe(false)
  })

  it('wants 1 to 3 different genres', () => {
    for (const genreIds of [[], [1, 2, 3, 4], [2, 2]]) {
      expect(comicFieldsSchema.safeParse({ ...valid, genreIds }).success).toBe(false)
    }
    expect(comicFieldsSchema.safeParse({ ...valid, genreIds: [1, 2, 3] }).success).toBe(true)
  })

  it('gives the messages in Ukrainian', () => {
    const result = comicFieldsSchema.safeParse({ ...valid, title: '' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toMatch(/[А-Яа-яІіЇї]/)
    }
  })
})

describe('episode access and price', () => {
  it('pairs free with no price and paid with 1-100 coins', () => {
    expect(checkEpisodeAccess('free', null)).toBeNull()
    expect(checkEpisodeAccess('free', 5)).not.toBeNull()
    expect(checkEpisodeAccess('paid', null)).not.toBeNull()
    expect(checkEpisodeAccess('paid', 0)).not.toBeNull()
    expect(checkEpisodeAccess('paid', 1)).toBeNull()
    expect(checkEpisodeAccess('paid', 100)).toBeNull()
    expect(checkEpisodeAccess('paid', 101)).not.toBeNull()
    expect(checkEpisodeAccess('paid', 2.5)).not.toBeNull()
  })

  it('applies it to the form', () => {
    expect(episodeFieldsSchema.safeParse({ title: 'A', accessType: 'paid', price: 10 }).success).toBe(true)
    expect(episodeFieldsSchema.safeParse({ title: 'A', accessType: 'paid' }).success).toBe(false)
  })

  it('forgives a minute of clock difference, no more', () => {
    const now = Date.parse('2030-01-01T12:00:00Z')
    expect(isPublishAtInPast('2030-01-01T11:59:30Z', now)).toBe(false)
    expect(isPublishAtInPast('2030-01-01T11:58:00Z', now)).toBe(true)
  })
})

describe('natural order of file names', () => {
  it('puts 2 before 10', () => {
    expect(['p10.png', 'p2.png', 'p1.png'].sort(naturalCompare)).toEqual(['p1.png', 'p2.png', 'p10.png'])
  })

  it('does not care for case or folders and is stable for equal names', () => {
    expect(sortNaturally(['B/2.png', 'a/10.png', 'a/9.png'])).toEqual(['a/9.png', 'a/10.png', 'B/2.png'])
  })
})

describe('social links', () => {
  it('keeps http(s) links only, without duplicates', () => {
    expect(parseSocialLinks('https://a.example/x, javascript:alert(1) nope\nhttp://b.example  https://a.example/x')).toEqual([
      'https://a.example/x',
      'http://b.example/',
    ])
  })
})
