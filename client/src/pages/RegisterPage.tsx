import { Link, useLocation } from 'react-router'
import { AuthCard } from '../components/AuthCard.tsx'
import { MailIcon } from '../components/icons.tsx'
import { PasswordField } from '../components/PasswordField.tsx'
import { PasswordRules } from '../components/PasswordRules.tsx'
import { TextField } from '../components/TextField.tsx'
import { useRegisterForm } from '../features/auth/useRegisterForm.ts'
import { passwordRules } from '../features/auth/validation.ts'

export function RegisterPage() {
  const form = useRegisterForm()
  const location = useLocation()

  return (
    <AuthCard
      title="Реєстрація"
      subtitle="Створіть акаунт, щоб отримати повний досвід MataInk!"
      formError={form.formError}
      submitting={form.submitting}
      submitLabel="Зареєструватися"
      submittingLabel="Реєстрація…"
      onSubmit={form.handleSubmit}
      footer={
        <>
          Вже є акаунт?
          <Link to="/login" state={location.state}>
            Увійти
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
        autoComplete="new-password"
        placeholder="Введіть пароль"
        value={form.values.password}
        error={form.errors.password}
        onChange={(value) => form.setField('password', value)}
        hint={<PasswordRules rules={passwordRules(form.values.password)} />}
      />
      <PasswordField
        label="Підтвердіть пароль"
        name="passwordConfirm"
        autoComplete="new-password"
        placeholder="Повторіть пароль"
        value={form.values.passwordConfirm}
        error={form.errors.passwordConfirm}
        onChange={(value) => form.setField('passwordConfirm', value)}
      />
    </AuthCard>
  )
}
