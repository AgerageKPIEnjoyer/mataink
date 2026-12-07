import { describe, expect, it } from 'vitest'
import { emptyQueue, hasPendingArchive, isBusy, isPaused, nextToStart, planAdd, queueReducer } from './uploadQueue.ts'
import type { QueueAction, QueueState } from './uploadQueue.ts'

const MB = 1024 * 1024
const image = (name: string, size = MB) => ({ name, size })
const none = { hasPendingArchive: false }

const run = (actions: QueueAction[], from: QueueState = emptyQueue) => actions.reduce(queueReducer, from)
const added = (...names: string[]) =>
  run([{ type: 'add', files: names.map((name, index) => ({ id: index + 1, name, size: 10, kind: 'image' as const })) }])
const statuses = (state: QueueState) => state.items.map((item) => item.status)

describe('planAdd', () => {
  it('puts pictures in natural order of their names', () => {
    const { accepted } = planAdd([image('p10.png'), image('p2.jpg'), image('P1.WEBP')], none)
    expect(accepted.map((file) => file.name)).toEqual(['P1.WEBP', 'p2.jpg', 'p10.png'])
    expect(accepted.every((file) => file.kind === 'image')).toBe(true)
  })

  it('keeps the original object, which is a File in the browser (its name and size are not own properties)', () => {
    class FakeFile {
      get name() {
        return 'a.png'
      }
      get size() {
        return 5
      }
    }
    const source = new FakeFile()
    const { accepted } = planAdd([source], none)
    expect(accepted[0]).toMatchObject({ name: 'a.png', size: 5, kind: 'image' })
    expect(accepted[0]?.source).toBe(source)
  })

  it('accepts one archive', () => {
    expect(planAdd([image('ep.cbz', 150 * MB)], none).accepted).toMatchObject([{ name: 'ep.cbz', size: 150 * MB, kind: 'archive' }])
  })

  it('explains CBR instead of accepting it', () => {
    const { accepted, rejected } = planAdd([image('ep.cbr')], none)
    expect(accepted).toEqual([])
    expect(rejected[0]?.reason).toContain('CBZ')
  })

  it('rejects the wrong type, an empty file and files over the limits', () => {
    const { accepted, rejected } = planAdd(
      [image('a.gif'), image('b.exe'), image('empty.png', 0), image('big.png', 10 * MB + 1), image('big.cbz', 200 * MB + 1), image('ok.png')],
      none,
    )
    expect(accepted.map((file) => file.name)).toEqual(['ok.png'])
    expect(rejected.map((file) => file.name)).toEqual(['a.gif', 'b.exe', 'empty.png', 'big.png', 'big.cbz'])
  })

  it('accepts exactly 10 MB and exactly 200 MB', () => {
    expect(planAdd([image('a.png', 10 * MB)], none).accepted).toHaveLength(1)
    expect(planAdd([image('a.cbz', 200 * MB)], none).accepted).toHaveLength(1)
  })

  it('does not mix an archive with pictures, nor take two archives', () => {
    const mixed = planAdd([image('a.cbz'), image('b.png')], none)
    expect(mixed.accepted).toEqual([])
    expect(mixed.rejected).toHaveLength(2)
    expect(planAdd([image('a.cbz'), image('b.cbz')], none).accepted).toEqual([])
  })

  it('does not take a second archive while one is waiting', () => {
    expect(planAdd([image('b.cbz')], { hasPendingArchive: true }).accepted).toEqual([])
  })
})

describe('the queue', () => {
  it('starts the files one by one, in order', () => {
    let state = added('a.png', 'b.png', 'c.png')
    const order: string[] = []
    for (let step = 0; step < 3; step += 1) {
      const item = nextToStart(state)
      expect(item).not.toBeNull()
      order.push(item!.name)
      state = run([{ type: 'start', id: item!.id }, { type: 'succeeded', id: item!.id }], state)
    }
    expect(order).toEqual(['a.png', 'b.png', 'c.png'])
    expect(nextToStart(state)).toBeNull()
    expect(statuses(state)).toEqual(['done', 'done', 'done'])
  })

  it('does not start another file while one is being sent', () => {
    const state = run([{ type: 'start', id: 1 }], added('a.png', 'b.png'))
    expect(nextToStart(state)).toBeNull()
  })

  it('pauses on a failure and keeps the rest waiting', () => {
    const state = run([{ type: 'start', id: 1 }, { type: 'failed', id: 1, message: 'Помилка' }], added('a.png', 'b.png'))
    expect(statuses(state)).toEqual(['failed', 'waiting'])
    expect(isPaused(state)).toBe(true)
    expect(nextToStart(state)).toBeNull()
    expect(state.items[0]?.error).toBe('Помилка')
  })

  it('retries the failed file first, with no progress and no error', () => {
    const failed = run(
      [{ type: 'start', id: 1 }, { type: 'progress', id: 1, fraction: 0.6 }, { type: 'failed', id: 1, message: 'x' }],
      added('a.png', 'b.png'),
    )
    const state = run([{ type: 'retry', id: 1 }], failed)
    expect(nextToStart(state)?.name).toBe('a.png')
    expect(state.items[0]).toMatchObject({ status: 'waiting', progress: 0, error: null })
  })

  it('skips a failed file and goes on with the next one', () => {
    const failed = run([{ type: 'start', id: 1 }, { type: 'failed', id: 1, message: 'x' }], added('a.png', 'b.png'))
    const state = run([{ type: 'skip', id: 1 }], failed)
    expect(statuses(state)).toEqual(['skipped', 'waiting'])
    expect(nextToStart(state)?.name).toBe('b.png')
  })

  it('cancels one file, or everything that is still open', () => {
    const state = added('a.png', 'b.png', 'c.png')
    expect(statuses(run([{ type: 'cancel', id: 2 }], state))).toEqual(['waiting', 'cancelled', 'waiting'])

    const midway = run([{ type: 'start', id: 1 }, { type: 'succeeded', id: 1 }, { type: 'start', id: 2 }, { type: 'cancelRest' }], state)
    expect(statuses(midway)).toEqual(['done', 'cancelled', 'cancelled'])
    expect(nextToStart(midway)).toBeNull()
    expect(isBusy(midway)).toBe(false)
  })

  it('never turns a finished file into something else', () => {
    const done = run([{ type: 'start', id: 1 }, { type: 'succeeded', id: 1 }], added('a.png'))
    const after = run([{ type: 'cancel', id: 1 }, { type: 'retry', id: 1 }, { type: 'skip', id: 1 }, { type: 'failed', id: 1, message: 'late' }], done)
    expect(statuses(after)).toEqual(['done'])
  })

  it('ignores a late answer of a file that was cancelled', () => {
    const cancelled = run([{ type: 'start', id: 1 }, { type: 'cancel', id: 1 }], added('a.png'))
    const after = run([{ type: 'succeeded', id: 1 }, { type: 'progress', id: 1, fraction: 0.9 }], cancelled)
    expect(statuses(after)).toEqual(['cancelled'])
  })

  it('never moves the progress backwards, nor past 100 %', () => {
    const state = run(
      [{ type: 'start', id: 1 }, { type: 'progress', id: 1, fraction: 0.7 }, { type: 'progress', id: 1, fraction: 0.3 }, { type: 'progress', id: 1, fraction: 4 }],
      added('a.png'),
    )
    expect(state.items[0]?.progress).toBe(1)
  })

  it('keeps the files of an earlier drop when more are added', () => {
    const state = run([{ type: 'add', files: [{ id: 3, name: 'c.png', size: 1, kind: 'image' }] }], added('a.png', 'b.png'))
    expect(state.items.map((item) => item.id)).toEqual([1, 2, 3])
  })

  it('clears what is finished and keeps what is open', () => {
    const state = run(
      [{ type: 'start', id: 1 }, { type: 'succeeded', id: 1 }, { type: 'cancel', id: 3 }, { type: 'clearFinished' }],
      added('a.png', 'b.png', 'c.png'),
    )
    expect(state.items.map((item) => item.name)).toEqual(['b.png'])
  })

  it('knows about a pending archive', () => {
    const state = run([{ type: 'add', files: [{ id: 1, name: 'a.cbz', size: 1, kind: 'archive' }] }])
    expect(hasPendingArchive(state)).toBe(true)
    expect(hasPendingArchive(run([{ type: 'cancel', id: 1 }], state))).toBe(false)
  })
})
