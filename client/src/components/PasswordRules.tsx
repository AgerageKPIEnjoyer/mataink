import { CheckCircleIcon } from './icons.tsx'
import styles from './PasswordRules.module.css'

/** Checklist under the new password field (screen 4.3). */
export function PasswordRules({ rules }: { rules: { label: string; met: boolean }[] }) {
  return (
    <ul className={styles.list}>
      {rules.map((rule) => (
        <li key={rule.label} className={rule.met ? styles.met : styles.rule}>
          <CheckCircleIcon />
          {rule.label}
          <span className="visually-hidden">{rule.met ? ' — виконано' : ' — ще не виконано'}</span>
        </li>
      ))}
    </ul>
  )
}
