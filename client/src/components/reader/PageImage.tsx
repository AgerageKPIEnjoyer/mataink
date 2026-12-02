import { useState } from 'react'
import styles from './PageImage.module.css'

interface PageImageProps {
  url: string
  alt: string
  loading: 'eager' | 'lazy'
  /** The first page matters most for the time to the first image. */
  highPriority: boolean
  /** Called when the image fails; the first failure of an episode makes the reader fetch fresh links. */
  onError: () => void
  /** The retry button: fetch fresh links. */
  onRetry: () => void
}

/**
 * One page of an episode. The image is shown at its own width, never enlarged, and scaled down only when it is wider
 * than the window. The sizes are not known in advance, so the frame keeps a minimum height until the image is there.
 */
export function PageImage({ url, alt, loading, highPriority, onError, onRetry }: PageImageProps) {
  const [loaded, setLoaded] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  if (failedUrl === url) {
    return (
      <div className={`${styles.frame} ${styles.failed}`} role="alert">
        <p>Не вдалося завантажити сторінку.</p>
        <button
          type="button"
          className={styles.retry}
          onClick={() => {
            setFailedUrl(null)
            setAttempt((value) => value + 1)
            onRetry()
          }}
        >
          Спробувати ще раз
        </button>
      </div>
    )
  }

  return (
    <div className={loaded ? styles.frame : `${styles.frame} ${styles.pending}`}>
      <img
        key={attempt}
        src={url}
        alt={alt}
        loading={loading}
        decoding="async"
        fetchPriority={highPriority ? 'high' : undefined}
        className={styles.image}
        // An image from the cache can be complete before React has attached onLoad.
        ref={(image) => {
          if (image?.complete && image.naturalWidth > 0) setLoaded(true)
        }}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFailedUrl(url)
          onError()
        }}
      />
    </div>
  )
}
