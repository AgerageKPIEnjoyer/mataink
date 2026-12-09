import { useEffect, useId, useRef, useState } from 'react'
import { IMAGE_EXTENSIONS } from '@mataink/shared'
import { planSingleDrop } from '../../features/author/fileDrop.ts'
import { useFileDrop } from '../../features/author/useFileDrop.ts'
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
  /** A picture from the picker or from a drop; the owner checks type and size. */
  onFile: (file: File) => void
  /** A drop that has no single file in it (a text, a link, several files). */
  onProblem: (message: string) => void
}

/** A square for dropping one picture, with a button as the keyboard way. Shows the chosen or the stored picture. */
export function ImageDropField({ currentUrl, file, disabled = false, error, title, hint, buttonLabel, onFile, onProblem }: ImageDropFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const [preview, setPreview] = useState<string | null>(null)
  const zone = useFileDrop({
    disabled,
    onFiles(files) {
      const plan = planSingleDrop(files)
      if ('error' in plan) onProblem(plan.error)
      else onFile(plan.file)
    },
  })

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

  return (
    <div>
      <div
        className={`${styles.zone} ${styles.cover} ${zone.active ? styles.zoneActive : ''} ${disabled ? styles.zoneOff : ''}`}
        {...zone.props}
      >
        {shown ? (
          <img className={styles.image} src={shown} alt="Обкладинка" draggable={false} />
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
