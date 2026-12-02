// A modal window: focus stays inside, Escape closes, the focus returns afterwards and the page does not scroll.
// Written by hand because Safari 15.0-15.3 and Firefox 95-97, which the ТЗ supports, lack <dialog>.showModal().
import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { trapTarget } from './focusTrap.ts'
import styles from './Modal.module.css'

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'

interface ModalProps {
  title: string
  onClose: () => void
  /** False while closing would lose something: Escape and the close button then do nothing. */
  closable?: boolean
  children: ReactNode
}

export function Modal({ title, onClose, closable = true, children }: ModalProps) {
  const dialog = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const latest = useRef({ onClose, closable })
  useEffect(() => {
    latest.current = { onClose, closable }
  })

  useEffect(() => {
    const opener = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (latest.current.closable) latest.current.onClose()
        return
      }
      if (event.key !== 'Tab' || !dialog.current) return
      const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const current = items.findIndex((item) => item === document.activeElement)
      const target = trapTarget(items.length, current, event.shiftKey)
      if (target === null) return
      event.preventDefault()
      ;(items[target] ?? dialog.current).focus()
    }
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = overflow
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    <div className={styles.backdrop}>
      <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button type="button" className={styles.close} onClick={onClose} disabled={!closable} aria-label="Закрити">
            ×
          </button>
        </header>
        {children}
      </div>
    </div>
  )
}
