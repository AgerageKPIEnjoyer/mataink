import { describe, expect, it } from 'vitest'
import {
  averageLabel,
  averageText,
  ratingControlKind,
  ratingsCountText,
  starFill,
  starLabel,
  STAR_VALUES,
} from './rating.ts'

describe('what the comic page offers for rating', () => {
  it('lets a reader choose', () => {
    expect(ratingControlKind('open', 'reader')).toBe('rate')
  })

  it('leads a guest to the login', () => {
    expect(ratingControlKind('open', null)).toBe('login')
  })

  it('tells the author that the own comic cannot be rated', () => {
    expect(ratingControlKind('own_comic', 'reader')).toBe('own_comic')
  })

  it('shows a moderator only the average, whatever the server says', () => {
    expect(ratingControlKind('open', 'moderator')).toBe('none')
    expect(ratingControlKind('own_comic', 'moderator')).toBe('none')
  })

  it('shows only the average of a comic that cannot be rated', () => {
    expect(ratingControlKind('unavailable', 'reader')).toBe('none')
    expect(ratingControlKind('unavailable', null)).toBe('none')
  })
})

describe('the stars', () => {
  it('are five, from 1 to 5', () => {
    expect(STAR_VALUES).toEqual([1, 2, 3, 4, 5])
  })

  it('fill up to the reader’s own rating', () => {
    expect(STAR_VALUES.map((star) => starFill(star, 3, null))).toEqual(['mine', 'mine', 'mine', 'off', 'off'])
  })

  it('are empty without a rating', () => {
    expect(STAR_VALUES.map((star) => starFill(star, null, null))).toEqual(['off', 'off', 'off', 'off', 'off'])
  })

  it('show the preview under the pointer instead of the own rating', () => {
    expect(STAR_VALUES.map((star) => starFill(star, 4, 2))).toEqual(['preview', 'preview', 'off', 'off', 'off'])
    expect(STAR_VALUES.map((star) => starFill(star, null, 5))).toEqual(Array(5).fill('preview'))
  })
})

describe('the words', () => {
  it('writes the average with its count', () => {
    expect(averageText(4.6, 8)).toBe('4.6 (8)')
    expect(averageText(5, 1)).toBe('5.0 (1)')
  })

  it('counts ratings in Ukrainian', () => {
    expect(ratingsCountText(1)).toBe('1 оцінка')
    expect(ratingsCountText(2)).toBe('2 оцінки')
    expect(ratingsCountText(5)).toBe('5 оцінок')
    expect(ratingsCountText(21)).toBe('21 оцінка')
    expect(ratingsCountText(11)).toBe('11 оцінок')
  })

  it('reads the average and a star aloud', () => {
    expect(averageLabel(4.6, 8)).toBe('Середня оцінка 4.6 з 5, 8 оцінок')
    expect(starLabel(3)).toBe('3 з 5')
  })
})
