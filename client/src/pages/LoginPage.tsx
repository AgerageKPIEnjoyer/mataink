import { Link, useLocation } from 'react-router'
import { AuthCard } from '../components/AuthCard.tsx'
import { MailIcon } from '../components/icons.tsx'
import { PasswordField } from '../components/PasswordField.tsx'
import { TextField } from '../components/TextField.tsx'
import { useLoginForm } from '../features/auth/useLoginForm.ts'

export function LoginPage() {
  const form = useLoginForm()
  const location = useLocation()

  return (
    <AuthCard
      title="З поверненням"
      subtitle="Увійдіть в акаунт MataInk, щоб читати комікси та публікувати власні."
      formError={form.formError}
      submitting={form.submitting}
      submitLabel="Увійти"
      submittingLabel="Вхід…"
      onSubmit={form.handleSubmit}
      footer={
        <>
          Немає акаунта?
          {/* Keeps the page to return to when switching forms. */}
          <Link to="/register" state={location.state}>
            Зареєструватися
          </Link>
        </>
      }
    >
      <TextField
        label="E-mail"
        type="email"
        name="email"
        autoComplete="email"
        placeholder="you@example.com"
        icon={<MailIcon />}
        value={form.values.email}
        error={form.errors.email}
        onChange={(value) => form.setField('email', value)}
      />
      <PasswordField
        label="Пароль"
        name="password"
        autoComplete="current-password"
        placeholder="Введіть пароль"
        value={form.values.password}
        error={form.errors.password}
        onChange={(value) => form.setField('password', value)}
      />
    </AuthCard>
  )
}
