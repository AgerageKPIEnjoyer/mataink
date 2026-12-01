import type { LoginRequest } from '@mataink/shared'
import { useAuth } from './useAuth.ts'
import { useAuthForm } from './useAuthForm.ts'
import { validateLogin } from './validation.ts'

export function useLoginForm() {
  const { login } = useAuth()
  return useAuthForm<LoginRequest>({
    initialValues: { email: '', password: '' },
    validate: validateLogin,
    submit: login,
  })
}
