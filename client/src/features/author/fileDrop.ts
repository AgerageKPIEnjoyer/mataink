// Dropping files onto the author's forms: the decisions that need no browser (tested here). The React side is
// useFileDrop.ts. A dropped file goes through exactly the same checks as a file from the picker: the same functions
// (validateCover, planAdd) decide, so type, size and count are never judged twice in two ways.

export const DROP_MESSAGES = {
  /** A text, a link or a picture dragged from a web page: there is no file to take. */
  notAFile: 'Це не файл. Перетягніть файл із комп’ютера або виберіть його кнопкою',
  oneImageOnly: 'Можна додати лише одне зображення',
} as const

/** Marks an element that takes dropped files; a file dropped anywhere else must not be allowed to open in the tab. */
export const DROP_ZONE_ATTRIBUTE = 'data-drop-zone'

/** True when the drag carries files from the computer (not a text, a link or an element of a page). */
export const carriesFiles = (types: ArrayLike<string> | null | undefined): boolean => Array.from(types ?? []).includes('Files')

/** The files of a drop, in the order they were dropped; empty when the drop was not a file drop. */
export const droppedFiles = (files: ArrayLike<File> | null | undefined): File[] => Array.from(files ?? [])

export type SingleDrop = { file: File } | { error: string }

/** One picture is expected (a cover, a preview): nothing and several are errors, one goes on to the usual checks. */
export function planSingleDrop(files: readonly File[]): SingleDrop {
  const [first, ...others] = files
  if (!first) return { error: DROP_MESSAGES.notAFile }
  if (others.length > 0) return { error: DROP_MESSAGES.oneImageOnly }
  return { file: first }
}

/** What the cursor shows over a zone: «copy» when it takes the drop, «not allowed» when it is switched off. */
export const dropEffectOf = (enabled: boolean): 'copy' | 'none' => (enabled ? 'copy' : 'none')

export type DepthChange = 'enter' | 'leave' | 'reset'

/**
 * dragenter and dragleave fire again for every child element the pointer crosses, so a plain flag would flicker.
 * Counting enters and leaves says when the pointer has really left the zone (depth 0).
 */
export function dragDepth(depth: number, change: DepthChange): number {
  if (change === 'enter') return depth + 1
  if (change === 'leave') return Math.max(0, depth - 1)
  return 0
}

/** True when the element, or one of its parents, is a drop zone. */
export const isInsideDropZone = (target: { closest?: (selector: string) => unknown } | null | undefined): boolean =>
  typeof target?.closest === 'function' && target.closest(`[${DROP_ZONE_ATTRIBUTE}]`) !== null
