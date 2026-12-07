import { useEffect, useId, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { IMAGE_EXTENSIONS } from '@mataink/shared'
import ui from './AuthorUi.module.css'
import styles from './ImageDropField.module.css'

interface ImageDropFieldProps {
  /** The picture that is stored already (a link), shown until a new file is chosen. */
  currentUrl: string | null
  file: File | null
  disabled?: boolean
  error?: string | null
  title: string
  hint: string
  buttonLabel: string
  onFile: (file: File) => void
}

/** A square for dropping one picture, with a button as the keyboard way. Shows the chosen or the stored picture. */
export function ImageDropField({ currentUrl, file, disabled = false, error, title, hint, buttonLabel, onFile }: ImageDropFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)

  // A temporary address of the chosen file; released when the file changes or the field goes away.
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only after the effect has made it
    setPreview(url)
    return () => {
      URL.revokeObjectURL(url)
      setPreview(null)
    }
  }, [file])

  const shown = file ? preview : currentUrl

  function drop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    const dropped = event.dataTransfer.files[0]
    if (!disabled && dropped) onFile(dropped)
  }

  return (
    <div>
      <div
        className={`${styles.zone} ${styles.cover} ${dragging ? styles.zoneActive : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          if (!disabled) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        {shown ? (
          <img className={styles.image} src={shown} alt="Обкладинка" />
        ) : (
          <>
            <span className={styles.icon} aria-hidden="true">
              ▣
            </span>
            <p className={styles.zoneTitle}>{title}</p>
            <p className={styles.zoneHint}>{hint}</p>
          </>
        )}
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept={IMAGE_EXTENSIONS.join(',')}
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          if (chosen) onFile(chosen)
          event.target.value = ''
        }}
      />
      <button
        type="button"
        className={ui.button}
        style={{ width: '100%', marginTop: 16 }}
        disabled={disabled}
        aria-describedby={error ? errorId : undefined}
        onClick={() => input.current?.click()}
      >
        {buttonLabel}
      </button>
      {error && (
        <p id={errorId} className={ui.error} role="alert" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  )
}
