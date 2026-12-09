import { useId, useRef } from 'react'
import { ARCHIVE_EXTENSIONS, IMAGE_EXTENSIONS } from '@mataink/shared'
import { useFileDrop } from '../../features/author/useFileDrop.ts'
import ui from './AuthorUi.module.css'
import styles from './EpisodeMedia.module.css'

interface UploadDropZoneProps {
  disabled: boolean
  /** Why files cannot be added now; shown instead of the usual hint. */
  disabledReason?: string
  /** The files of the picker or of a drop. A drop that carries no file (a text, a link) gives an empty list. */
  onFiles: (files: File[]) => void
}

/** Drop files here or choose them with the button (the keyboard way). Accepts several files. */
export function UploadDropZone({ disabled, disabledReason, onFiles }: UploadDropZoneProps) {
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const zone = useFileDrop({ disabled, onFiles })

  return (
    <div
      className={`${styles.dropzone} ${zone.active ? styles.dropzoneActive : ''} ${disabled ? styles.dropzoneOff : ''}`}
      {...zone.props}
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
          const chosen = [...(event.target.files ?? [])]
          if (chosen.length > 0) onFiles(chosen)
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
