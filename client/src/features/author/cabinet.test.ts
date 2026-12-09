import { AUTHOR_MESSAGES, canRestoreEpisode } from '@mataink/shared'
import type { EpisodeStatus } from '@mataink/shared'
import { describe, expect, it } from 'vitest'
import { comicDeleteBlock, episodeDeleteBlock, hiddenEpisodeTitle, restoreBlock } from './cabinet.ts'

describe('delete of an episode in the cabinet', () => {
  it('is blocked only while the episode is on moderation, with the server’s words', () => {
    expect(episodeDeleteBlock({ status: 'on_moderation' })).toBe(AUTHOR_MESSAGES.deleteOnModeration)
    const others: EpisodeStatus[] = ['draft', 'approved', 'published', 'returned', 'rejected']
    for (const status of others) {
      expect(episodeDeleteBlock({ status })).toBeNull()
    }
  })
})

describe('delete of a project in the cabinet', () => {
  it('is blocked while any of its episodes is on moderation, with the server’s words', () => {
    const episodes = (...statuses: EpisodeStatus[]) => ({ episodes: statuses.map((status) => ({ status })) })
    expect(comicDeleteBlock(episodes('draft', 'on_moderation'))).toBe(AUTHOR_MESSAGES.deleteComicOnModeration)
    expect(comicDeleteBlock(episodes('draft', 'returned', 'rejected', 'published', 'approved'))).toBeNull()
    expect(comicDeleteBlock(episodes())).toBeNull()
  })
})

describe('hidden episodes', () => {
  it('show the stored number, so a gap in the numbering stays visible', () => {
    expect(hiddenEpisodeTitle({ number: 3, title: 'Дощ' })).toBe('Епізод 3: Дощ')
  })

  it('can be restored unless a moderator rejected them', () => {
    const statuses: EpisodeStatus[] = ['draft', 'on_moderation', 'approved', 'published', 'returned', 'rejected']
    expect(statuses.filter(canRestoreEpisode)).toEqual(['draft', 'on_moderation', 'approved', 'published', 'returned'])
    expect(restoreBlock({ restorable: true })).toBeNull()
    expect(restoreBlock({ restorable: false })).toBe(AUTHOR_MESSAGES.restoreRejected)
  })
})
