import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import styles from './TextField.module.css'

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  label: string
  icon?: ReactNode
  error?: string
  onChange: (value: string) => void
  /** A control inside the right edge of the field. */
  trailing?: ReactNode
  /** Extra text under the field, announced together with it. */
  hint?: ReactNode
}

export function TextField({ label, icon, error, onChange, trailing, hint, ...input }: TextFieldProps) {
  const id = useId()
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ') || undefined

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.control}>
        {icon && <span className={styles.icon}>{icon}</span>}
        <input
          {...input}
          id={id}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
        {trailing}
      </div>
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
      {hint && <div id={hintId}>{hint}</div>}
    </div>
  )
}
