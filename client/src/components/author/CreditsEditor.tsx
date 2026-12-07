import { useId } from 'react'
import { CREDIT_ROLE_PRESETS, canAddCredit } from '../../features/author/projectForm.ts'
import type { CreditValues } from '../../features/author/projectForm.ts'
import ui from './AuthorUi.module.css'
import styles from './CreditsEditor.module.css'

const OTHER = '__other'

interface CreditsEditorProps {
  credits: CreditValues[]
  disabled?: boolean
  error?: string
  onChange: (credits: CreditValues[]) => void
}

/** Rows «role + name». The role is chosen from a short list or typed (up to 50 characters). */
export function CreditsEditor({ credits, disabled = false, error, onChange }: CreditsEditorProps) {
  const id = useId()
  const update = (index: number, change: Partial<CreditValues>) =>
    onChange(credits.map((credit, i) => (i === index ? { ...credit, ...change } : credit)))

  return (
    <div>
      {credits.map((credit, index) => {
        const preset = (CREDIT_ROLE_PRESETS as readonly string[]).includes(credit.role)
        const selectValue = preset ? credit.role : OTHER
        return (
          // The rows have no identity of their own and are never reordered, so the position is the key.
          <div className={styles.row} key={index}>
            <select
              className={ui.select}
              aria-label={`Роль автора ${index + 1}`}
              value={selectValue}
              disabled={disabled}
              onChange={(event) => update(index, { role: event.target.value === OTHER ? '' : event.target.value })}
            >
              {CREDIT_ROLE_PRESETS.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
              <option value={OTHER}>Інша роль…</option>
            </select>
            <input
              className={ui.input}
              aria-label={`Ім’я автора ${index + 1}`}
              placeholder="Ім’я автора"
              maxLength={100}
              value={credit.name}
              disabled={disabled}
              onChange={(event) => update(index, { name: event.target.value })}
            />
            <button
              type="button"
              className={styles.remove}
              disabled={disabled || credits.length <= 1}
              aria-label={`Видалити автора ${index + 1}`}
              onClick={() => onChange(credits.filter((_, i) => i !== index))}
            >
              × Видалити
            </button>
            {!preset && (
              <input
                id={`${id}-role-${index}`}
                className={`${ui.input} ${styles.custom}`}
                aria-label={`Назва ролі ${index + 1}`}
                placeholder="Назва ролі"
                maxLength={50}
                value={credit.role}
                disabled={disabled}
                onChange={(event) => update(index, { role: event.target.value })}
              />
            )}
          </div>
        )
      })}
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className={ui.button}
        disabled={disabled || !canAddCredit(credits)}
        onClick={() => onChange([...credits, { name: '', role: CREDIT_ROLE_PRESETS[0] }])}
      >
        + Додати автора
      </button>
    </div>
  )
}
