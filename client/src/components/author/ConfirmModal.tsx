import { useState } from 'react'
import { Modal } from '../Modal.tsx'
import styles from './AuthorUi.module.css'

interface ConfirmModalProps {
  title: string
  children: React.ReactNode
  confirmLabel: string
  /** Red for destructive actions. */
  danger?: boolean
  onConfirm: () => Promise<void>
  onClose: () => void
}

/** «Are you sure?». Stays open and shows the reason when the action fails. */
export function ConfirmModal({ title, children, confirmLabel, danger = false, onConfirm, onClose }: ConfirmModalProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Щось пішло не так. Спробуйте пізніше')
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} closable={!busy}>
      <div style={{ margin: '12px 0 20px', lineHeight: 1.55 }}>{children}</div>
      {error && (
        <p className={styles.error} role="alert" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}
      <div className={styles.actions} style={{ borderTop: 0, paddingTop: 0, margin: 0 }}>
        <button type="button" className={styles.button} onClick={onClose} disabled={busy}>
          Скасувати
        </button>
        <button type="button" className={danger ? styles.buttonDanger : styles.buttonPrimary} onClick={confirm} disabled={busy}>
          {busy ? 'Зачекайте…' : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
