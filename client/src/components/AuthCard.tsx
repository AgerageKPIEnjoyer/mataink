// Centered card of the login and registration pages (screens 4.2 and 4.3).
import type { FormEventHandler, ReactNode } from 'react'
import { Link } from 'react-router'
import { AlertIcon } from './icons.tsx'
import styles from './AuthCard.module.css'

interface AuthCardProps {
  title: string
  subtitle: string
  formError: string | null
  submitting: boolean
  submitLabel: string
  submittingLabel: string
  onSubmit: FormEventHandler<HTMLFormElement>
  footer: ReactNode
  children: ReactNode
}

export function AuthCard(props: AuthCardProps) {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <p className={styles.logo}>MataInk</p>
        <h1 className={styles.title}>{props.title}</h1>
        <p className={styles.subtitle}>{props.subtitle}</p>

        {/* The live region stays in the DOM, so screen readers announce a new message. */}
        <div role="alert">
          {props.formError && (
            <p className={styles.formError}>
              <AlertIcon />
              {props.formError}
            </p>
          )}
        </div>

        {/* noValidate: the messages come from our own Ukrainian validation. */}
        <form noValidate onSubmit={props.onSubmit}>
          {props.children}
          <button type="submit" className={styles.submit} disabled={props.submitting} aria-busy={props.submitting}>
            {props.submitting ? props.submittingLabel : props.submitLabel}
          </button>
        </form>

        <p className={styles.footer}>{props.footer}</p>
      </section>
      <Link to="/" className={styles.back}>
        ← Повернутися до каталогу
      </Link>
    </main>
  )
}
