import { describe, expect, it } from 'vitest'
import { MEDIA_MESSAGES } from '@mataink/shared'
import {
  carriesFiles,
  DROP_MESSAGES,
  DROP_ZONE_ATTRIBUTE,
  dragDepth,
  droppedFiles,
  dropEffectOf,
  isInsideDropZone,
  planSingleDrop,
} from './fileDrop.ts'
import { planAdd } from './uploadQueue.ts'
import { validateCover } from './projectForm.ts'

// The tests run without a browser, so a file is only what the code reads from it: a name and a size.
const file = (name: string, size = 1000): File => ({ name, size }) as File

describe('what a drag carries', () => {
  it('knows a file drag from a text, a link or a page element', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/uri-list', 'Files'])).toBe(true)
    expect(carriesFiles(['text/plain'])).toBe(false)
    expect(carriesFiles(['text/uri-list', 'text/html'])).toBe(false)
    expect(carriesFiles([])).toBe(false)
    expect(carriesFiles(null)).toBe(false)
    expect(carriesFiles(undefined)).toBe(false)
  })

  it('takes the dropped files in order, and none from a drop without files', () => {
    const list = [file('b.png'), file('a.png')]
    expect(droppedFiles(list).map((dropped) => dropped.name)).toEqual(['b.png', 'a.png'])
    expect(droppedFiles([])).toEqual([])
    expect(droppedFiles(null)).toEqual([])
  })
})

describe('one picture (cover, preview)', () => {
  it('passes a single file on to the usual checks', () => {
    const picture = file('cover.png')
    expect(planSingleDrop([picture])).toEqual({ file: picture })
  })

  it('reports a drop with no file, and a drop of several', () => {
    expect(planSingleDrop([])).toEqual({ error: DROP_MESSAGES.notAFile })
    expect(planSingleDrop([file('a.png'), file('b.png')])).toEqual({ error: DROP_MESSAGES.oneImageOnly })
  })

  it('writes both messages in Ukrainian', () => {
    expect(DROP_MESSAGES.notAFile).toMatch(/файл/)
    expect(DROP_MESSAGES.oneImageOnly).toMatch(/одне зображення/)
  })

  it('judges a dropped cover exactly like a picked one: wrong type, empty file, too large', () => {
    const pass = planSingleDrop([file('notes.txt')])
    expect('file' in pass && validateCover(pass.file)).toBe(MEDIA_MESSAGES.imageTypeUnsupported)
    const empty = planSingleDrop([file('empty.png', 0)])
    expect('file' in empty && validateCover(empty.file)).toBe(MEDIA_MESSAGES.fileRequired)
    const big = planSingleDrop([file('huge.png', 6 * 1024 * 1024)])
    expect('file' in big && validateCover(big.file)).toBe(MEDIA_MESSAGES.coverTooLarge)
    const fine = planSingleDrop([file('ok.webp', 1024)])
    expect('file' in fine && validateCover(fine.file)).toBeNull()
  })
})

describe('episode files go through the same plan as the picker', () => {
  it('names the wrong type instead of dropping it silently', () => {
    const plan = planAdd([file('notes.txt'), file('page1.png')], { hasPendingArchive: false })
    expect(plan.accepted.map((accepted) => accepted.name)).toEqual(['page1.png'])
    expect(plan.rejected).toEqual([{ name: 'notes.txt', reason: expect.stringContaining('CBZ') }])
  })
})

describe('the cursor and the highlight', () => {
  it('shows «copy» over a zone that takes the drop and «not allowed» over a disabled one', () => {
    expect(dropEffectOf(true)).toBe('copy')
    expect(dropEffectOf(false)).toBe('none')
  })

  it('counts enters and leaves, so crossing child elements does not switch the highlight off', () => {
    let depth = 0
    depth = dragDepth(depth, 'enter') // the zone
    depth = dragDepth(depth, 'enter') // a child of the zone
    depth = dragDepth(depth, 'leave') // leaving the zone for its child
    expect(depth).toBe(1)
    depth = dragDepth(depth, 'leave') // really leaving
    expect(depth).toBe(0)
  })

  it('never goes below zero, and a drop resets it', () => {
    expect(dragDepth(0, 'leave')).toBe(0)
    expect(dragDepth(3, 'reset')).toBe(0)
  })
})

describe('a file dropped beside a zone', () => {
  const inside = { closest: (selector: string) => (selector === `[${DROP_ZONE_ATTRIBUTE}]` ? {} : null) }
  const outside = { closest: () => null }

  it('is recognised by the marker of the zone', () => {
    expect(DROP_ZONE_ATTRIBUTE).toBe('data-drop-zone')
    expect(isInsideDropZone(inside)).toBe(true)
    expect(isInsideDropZone(outside)).toBe(false)
  })

  it('is outside when the target is not an element (the document, nothing)', () => {
    expect(isInsideDropZone(null)).toBe(false)
    expect(isInsideDropZone(undefined)).toBe(false)
    expect(isInsideDropZone({})).toBe(false)
  })
})
