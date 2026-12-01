import type { RegisterRequest } from '@mataink/shared'
import { useAuth } from './useAuth.ts'
import { useAuthForm } from './useAuthForm.ts'
import { validateRegister } from './validation.ts'

export function useRegisterForm() {
  const { register } = useAuth()
  return useAuthForm<RegisterRequest>({
    initialValues: { email: '', password: '', passwordConfirm: '' },
    validate: validateRegister,
    submit: register,
  })
}
