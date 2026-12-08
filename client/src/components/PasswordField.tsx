import { useState } from 'react'
import { EyeIcon, EyeOffIcon, LockIcon } from './icons.tsx'
import { TextField } from './TextField.tsx'
import type { TextFieldProps } from './TextField.tsx'
import styles from './PasswordField.module.css'

type PasswordFieldProps = Omit<TextFieldProps, 'icon' | 'trailing' | 'type'> & {
  /** Without the lock in front, as in the profile settings (screen 4.14). */
  plain?: boolean
}

export function PasswordField({ plain = false, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)

  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      autoCapitalize="none"
      spellCheck={false}
      icon={plain ? undefined : <LockIcon />}
      trailing={
        <button
          type="button"
          className={styles.toggle}
          aria-label={visible ? 'Приховати пароль' : 'Показати пароль'}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      }
    />
  )
}
