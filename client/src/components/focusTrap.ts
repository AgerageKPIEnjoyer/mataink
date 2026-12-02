/**
 * Keeps Tab inside a dialog with `count` focusable elements. `current` is the index of the focused one, -1 when the
 * focus is on none of them. Returns the element to move to, -1 to stay on the dialog itself, or null to let the
 * browser move the focus as usual (it handles groups of radio buttons better than a list of elements would).
 */
export function trapTarget(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return -1
  if (current === -1) return backwards ? count - 1 : 0
  if (backwards) return current === 0 ? count - 1 : null
  return current === count - 1 ? 0 : null
}
