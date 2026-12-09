import { describe, expect, it } from 'vitest'
import { likeControlKind, likesCountText, likesDisplayLabel } from './like.ts'

describe('what the reader page offers for liking', () => {
  it('lets a reader press the button', () => {
    expect(likeControlKind('open', 'reader')).toBe('toggle')
  })

  it('leads a guest to the login', () => {
    expect(likeControlKind('open', null)).toBe('login')
  })

  it('tells the author that the own episode cannot be liked', () => {
    expect(likeControlKind('own_episode', 'reader')).toBe('own_episode')
  })

  it('shows a moderator only the count, whatever the server says', () => {
    expect(likeControlKind('open', 'moderator')).toBe('none')
    expect(likeControlKind('own_episode', 'moderator')).toBe('none')
  })

  it('shows only the count of an episode that cannot be liked', () => {
    expect(likeControlKind('unavailable', 'reader')).toBe('none')
    expect(likeControlKind('unavailable', null)).toBe('none')
  })
})

describe('the words', () => {
  it('counts likes in Ukrainian', () => {
    expect(likesCountText(0)).toBe('0 вподобань')
    expect(likesCountText(1)).toBe('1 вподобання')
    expect(likesCountText(3)).toBe('3 вподобання')
    expect(likesCountText(5)).toBe('5 вподобань')
    expect(likesCountText(11)).toBe('11 вподобань')
    expect(likesCountText(21)).toBe('21 вподобання')
  })

  it('says in the list when the reader’s own like is among them', () => {
    expect(likesDisplayLabel(2, false)).toBe('2 вподобання')
    expect(likesDisplayLabel(2, true)).toBe('2 вподобання, серед них і ваше')
  })
})
