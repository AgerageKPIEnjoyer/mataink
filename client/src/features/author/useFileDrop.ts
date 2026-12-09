import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { carriesFiles, DROP_ZONE_ATTRIBUTE, dragDepth, droppedFiles, dropEffectOf, isInsideDropZone } from './fileDrop.ts'

interface FileDropOptions {
  /** When true the zone refuses the drop (the cursor shows «not allowed») and calls nothing. */
  disabled: boolean
  /** Called with the dropped files; an empty list means the drop carried no file (a text, a link). */
  onFiles: (files: File[]) => void
}

/**
 * Makes an element a place to drop files. Spread `props` on it, and use `active` to highlight it.
 * Every kind of drag is accepted over the zone (so a text or a link shows the usual error instead of being ignored);
 * a disabled zone refuses all of them, so the browser does not offer a drop that would be thrown away.
 */
export function useFileDrop({ disabled, onFiles }: FileDropOptions) {
  const [active, setActive] = useState(false)
  const depth = useRef(0)

  const props = {
    [DROP_ZONE_ATTRIBUTE]: '',
    onDragEnter(event: DragEvent<HTMLElement>) {
      event.preventDefault()
      depth.current = dragDepth(depth.current, 'enter')
      if (!disabled) setActive(true)
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      event.preventDefault()
      event.dataTransfer.dropEffect = dropEffectOf(!disabled)
    },
    onDragLeave() {
      depth.current = dragDepth(depth.current, 'leave')
      if (depth.current === 0) setActive(false)
    },
    onDrop(event: DragEvent<HTMLElement>) {
      event.preventDefault()
      depth.current = dragDepth(depth.current, 'reset')
      setActive(false)
      if (!disabled) onFiles(droppedFiles(event.dataTransfer.files))
    },
  }

  return { active: active && !disabled, props }
}

/**
 * A file that is dropped beside a zone is opened by the browser in the tab, and the form with everything typed into it
 * is gone. While a page with zones is open, a file drag outside them is refused (the cursor shows «not allowed»).
 */
export function useStrayDropGuard(): void {
  useEffect(() => {
    const refuse = (event: globalThis.DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types) || isInsideDropZone(event.target as Element | null)) return
      event.preventDefault()
      if (event.type === 'dragover' && event.dataTransfer) event.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', refuse)
    window.addEventListener('drop', refuse)
    return () => {
      window.removeEventListener('dragover', refuse)
      window.removeEventListener('drop', refuse)
    }
  }, [])
}
