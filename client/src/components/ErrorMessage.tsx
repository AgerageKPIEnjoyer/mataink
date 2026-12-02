import styles from './ErrorMessage.module.css'

interface ErrorMessageProps {
  error: { message: string }
  onRetry?: () => void
}

/** A failed request: what went wrong, and a button to try again. */
export function ErrorMessage({ error, onRetry }: ErrorMessageProps) {
  return (
    <div className={styles.box} role="alert">
      <p className={styles.text}>{error.message}</p>
      {onRetry && (
        <button type="button" className={styles.retry} onClick={onRetry}>
          Спробувати ще раз
        </button>
      )}
    </div>
  )
}
