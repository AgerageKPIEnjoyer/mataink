// The purchase confirmation window (screen 4.9). Without enough coins it offers a top-up instead (ТЗ 4.1.4-06).
import { pluralize } from '@mataink/shared'
import type { LockedEpisode } from '../../features/reader/readerState.ts'
import { usePurchase } from '../../features/finance/hooks.ts'
import { purchaseSummary } from '../../features/finance/purchaseModel.ts'
import { Modal } from '../Modal.tsx'
import { CoinChip } from './CoinChip.tsx'
import styles from './PurchaseModal.module.css'

interface PurchaseModalProps {
  episode: LockedEpisode & { price: number }
  balance: number
  onClose: () => void
  /** The episode was bought (or has changed): it has to be loaded again. */
  onDone: () => void
  onTopUp: (missing: number) => void
}

export function PurchaseModal({ episode, balance, onClose, onDone, onTopUp }: PurchaseModalProps) {
  const { price, message, blocked, busy, confirm } = usePurchase(
    { comicId: episode.comicId, number: episode.number, price: episode.price },
    onDone,
  )
  const summary = purchaseSummary(price, balance)

  return (
    <Modal title="Підтвердження купівлі" onClose={onClose} closable={!busy}>
      <div className={styles.item}>
        {episode.previewUrl ? (
          <img src={episode.previewUrl} alt="" className={styles.preview} />
        ) : (
          <span className={styles.preview} aria-hidden="true" />
        )}
        <div className={styles.about}>
          <span className={styles.caption}>Ви купуєте</span>
          <strong className={styles.name}>
            {episode.comicTitle} – Епізод {episode.number}
          </strong>
          <span className={styles.caption}>
            {episode.pageCount} {pluralize(episode.pageCount, 'сторінка', 'сторінки', 'сторінок')}
          </span>
        </div>
      </div>

      <dl className={styles.amounts}>
        <div className={styles.line}>
          <dt>Вартість</dt>
          <dd>
            <CoinChip coins={price} />
          </dd>
        </div>
        <div className={styles.line}>
          <dt>Ваш баланс</dt>
          <dd>
            <CoinChip coins={balance} />
          </dd>
        </div>
        <div className={`${styles.line} ${styles.total}`}>
          <dt>{summary.affordable ? 'Баланс після купівлі' : 'Не вистачає'}</dt>
          <dd className={summary.affordable ? undefined : styles.missing}>
            {summary.affordable ? summary.balanceAfter : summary.missing} C
          </dd>
        </div>
      </dl>

      <p className={styles.note}>Доступ назавжди. Читайте будь-коли.</p>

      {message && (
        <p className={styles.message} role="alert">
          {message}
        </p>
      )}

      <div className={styles.buttons}>
        {summary.affordable ? (
          <button type="button" className={styles.primary} onClick={() => void confirm()} disabled={busy || blocked}>
            {busy ? 'Купівля…' : 'Підтвердити купівлю →'}
          </button>
        ) : (
          <button type="button" className={styles.primary} onClick={() => onTopUp(summary.missing)} disabled={blocked}>
            Поповнити баланс
          </button>
        )}
        <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>
          Скасувати
        </button>
      </div>
    </Modal>
  )
}
