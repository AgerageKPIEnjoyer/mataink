import type { QueueState, RejectedFile } from '../../features/author/uploadQueue.ts'
import { formatSize, isPaused } from '../../features/author/uploadQueue.ts'
import ui from './AuthorUi.module.css'
import styles from './EpisodeMedia.module.css'

interface UploadQueueListProps {
  state: QueueState
  rejected: RejectedFile[]
  onCancel: (id: number) => void
  onRetry: (id: number) => void
  onSkip: (id: number) => void
  onCancelRest: () => void
  onClear: () => void
}

/** The queue of fig. 4.10: name, size, progress; a failed file stops the queue until the author decides. */
export function UploadQueueList({ state, rejected, onCancel, onRetry, onSkip, onCancelRest, onClear }: UploadQueueListProps) {
  const paused = isPaused(state)
  const finished = state.items.some((item) => item.status === 'done' || item.status === 'skipped' || item.status === 'cancelled')

  return (
    <div>
      {rejected.length > 0 && (
        <ul className={styles.rejected} role="alert">
          {rejected.map((file) => (
            <li key={`${file.name}:${file.reason}`}>
              {file.name ? `${file.name}: ` : ''}
              {file.reason}
            </li>
          ))}
        </ul>
      )}
      {state.items.length > 0 && (
        <>
          <h3 className={styles.queueTitle}>Черга завантаження</h3>
          {paused && (
            <p className={`${ui.banner} ${ui.bannerDanger}`} role="status">
              Завантаження зупинено через помилку. Повторіть спробу, пропустіть файл або скасуйте решту.
            </p>
          )}
          <ul className={styles.queue}>
            {state.items.map((item) => {
              const percent = Math.round(item.progress * 100)
              return (
                <li key={item.id} className={`${styles.item} ${item.status === 'failed' ? styles.itemFailed : ''}`}>
                  <div className={styles.itemTop}>
                    <span className={styles.name}>{item.name}</span>
                    <span className={styles.size}>{formatSize(item.size)}</span>
                    <span
                      className={`${styles.state} ${item.status === 'done' ? styles.stateDone : ''} ${
                        item.status === 'waiting' || item.status === 'skipped' || item.status === 'cancelled' ? styles.stateMuted : ''
                      }`}
                    >
                      {item.status === 'waiting' && 'Очікує'}
                      {item.status === 'uploading' && (percent >= 100 ? 'Обробка…' : `${percent}%`)}
                      {item.status === 'done' && '100% ✓'}
                      {item.status === 'failed' && 'Помилка'}
                      {item.status === 'skipped' && 'Пропущено'}
                      {item.status === 'cancelled' && 'Скасовано'}
                    </span>
                    {(item.status === 'waiting' || item.status === 'uploading') && (
                      <button type="button" className={styles.stop} aria-label={`Скасувати ${item.name}`} onClick={() => onCancel(item.id)}>
                        ×
                      </button>
                    )}
                  </div>
                  {(item.status === 'uploading' || item.status === 'done') && (
                    <div
                      className={styles.bar}
                      role="progressbar"
                      aria-label={item.name}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={percent}
                    >
                      <div className={`${styles.barFill} ${item.status === 'done' ? styles.barDone : ''}`} style={{ width: `${percent}%` }} />
                    </div>
                  )}
                  {item.status === 'failed' && (
                    <>
                      <p className={styles.failure}>{item.error}</p>
                      <div className={styles.failureActions}>
                        <button type="button" className={ui.buttonLink} onClick={() => onRetry(item.id)}>
                          Повторити
                        </button>
                        <button type="button" className={ui.buttonLink} onClick={() => onSkip(item.id)}>
                          Пропустити
                        </button>
                        <button type="button" className={ui.buttonLink} onClick={onCancelRest}>
                          Скасувати решту
                        </button>
                      </div>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          {finished && (
            <button type="button" className={ui.buttonLink} style={{ marginTop: 10 }} onClick={onClear}>
              Очистити список
            </button>
          )}
        </>
      )}
    </div>
  )
}
