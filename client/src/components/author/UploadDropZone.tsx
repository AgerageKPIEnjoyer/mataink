import { useId, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ARCHIVE_EXTENSIONS, IMAGE_EXTENSIONS } from '@mataink/shared'
import ui from './AuthorUi.module.css'
import styles from './EpisodeMedia.module.css'

interface UploadDropZoneProps {
  disabled: boolean
  /** Why files cannot be added now; shown instead of the usual hint. */
  disabledReason?: string
  onFiles: (files: File[]) => void
}

/** Drop files here or choose them with the button (the keyboard way). Accepts several files. */
export function UploadDropZone({ disabled, disabledReason, onFiles }: UploadDropZoneProps) {
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const [dragging, setDragging] = useState(false)

  function drop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    if (!disabled) onFiles([...event.dataTransfer.files])
  }

  return (
    <div
      className={`${styles.dropzone} ${dragging ? styles.dropzoneActive : ''} ${disabled ? styles.dropzoneOff : ''}`}
      onDragOver={(event) => {
        event.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      <span className={styles.icon} aria-hidden="true">
        ⇧
      </span>
      <p className={styles.dropTitle}>Перетягніть або виберіть файли з комп’ютера</p>
      <p className={styles.dropHint} id={hintId}>
        {disabledReason ??
          'CBZ або JPG, PNG, WebP. Архів: до 200 МБ, до 200 сторінок; окреме зображення: до 10 МБ, шириною до 2400 px. Архів замінює всі сторінки епізоду.'}
      </p>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={[...ARCHIVE_EXTENSIONS, ...IMAGE_EXTENSIONS].join(',')}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])])
          event.target.value = ''
        }}
      />
      <button
        type="button"
        className={ui.button}
        disabled={disabled}
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
      >
        Вибрати файли
      </button>
    </div>
  )
}
