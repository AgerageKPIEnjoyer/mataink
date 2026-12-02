import { Link } from 'react-router'
import type { LockedPanelModel } from '../../features/reader/readerState.ts'
import { comicPath } from '../../features/catalog/paths.ts'
import styles from './LockedPanel.module.css'

interface LockedPanelProps {
  model: LockedPanelModel
  comicId: string
  /** Where the login and registration pages return to afterwards. */
  returnTo: string
}

/** Shown instead of the pages of a paid episode that the viewer cannot read. */
export function LockedPanel({ model, comicId, returnTo }: LockedPanelProps) {
  return (
    <section className={styles.panel} aria-labelledby="locked-heading">
      <h2 id="locked-heading" className={styles.heading}>
        {model.heading}
      </h2>
      <p className={styles.message}>{model.message}</p>
      <div className={styles.actions}>
        {model.actions.includes('login') && (
          <Link to="/login" state={{ from: returnTo }} className={styles.primary}>
            Увійти
          </Link>
        )}
        {model.actions.includes('register') && (
          <Link to="/register" state={{ from: returnTo }} className={styles.secondary}>
            Реєстрація
          </Link>
        )}
        {model.actions.includes('buy-disabled') && (
          <button type="button" className={styles.primary} disabled>
            Придбати
          </button>
        )}
      </div>
      {model.note && <p className={styles.note}>{model.note}</p>}
      <Link to={comicPath(comicId)} className={styles.back}>
        До сторінки коміксу
      </Link>
    </section>
  )
}
