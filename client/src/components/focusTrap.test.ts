import { describe, expect, it } from 'vitest'
import { trapTarget } from './focusTrap.ts'

describe('trapTarget: Tab inside a dialog', () => {
  it('wraps from the last element to the first and back', () => {
    expect(trapTarget(4, 3, false)).toBe(0)
    expect(trapTarget(4, 0, true)).toBe(3)
  })

  it('leaves moves inside the dialog to the browser', () => {
    expect(trapTarget(4, 0, false)).toBeNull()
    expect(trapTarget(4, 2, false)).toBeNull()
    expect(trapTarget(4, 2, true)).toBeNull()
    expect(trapTarget(4, 3, true)).toBeNull()
  })

  it('brings a focus that is on none of the elements back inside', () => {
    expect(trapTarget(4, -1, false)).toBe(0)
    expect(trapTarget(4, -1, true)).toBe(3)
  })

  it('keeps the focus on the dialog when nothing in it can be focused', () => {
    expect(trapTarget(0, -1, false)).toBe(-1)
    expect(trapTarget(0, -1, true)).toBe(-1)
  })

  it('keeps a single element focused', () => {
    expect(trapTarget(1, 0, false)).toBe(0)
    expect(trapTarget(1, 0, true)).toBe(0)
  })
})
