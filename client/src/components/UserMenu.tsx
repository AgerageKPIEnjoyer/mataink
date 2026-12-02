import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { UserDto } from '@mataink/shared'
import { ChevronDownIcon } from './icons.tsx'
import styles from './UserMenu.module.css'

interface UserMenuProps {
  user: UserDto
  onLogout: () => Promise<void>
}

/** Avatar (or the first letter of the nickname) with a dropdown. */
export function UserMenu({ user, onLogout }: UserMenuProps) {
  const [open, setOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [failed, setFailed] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  async function handleLogout() {
    setLoggingOut(true)
    setFailed(false)
    try {
      await onLogout()
    } catch {
      setFailed(true)
      setLoggingOut(false)
    }
  }

  return (
    <div className={styles.menu} ref={container}>
      <button
        type="button"
        ref={toggle}
        className={styles.toggle}
        aria-expanded={open}
        aria-label={`Меню користувача ${user.nickname}`}
        onClick={() => {
          setOpen((value) => !value)
          setFailed(false)
        }}
      >
        {user.avatarUrl ? (
          <img className={styles.avatar} src={user.avatarUrl} alt="" />
        ) : (
          <span className={styles.avatar} aria-hidden="true">
            {[...user.nickname][0]?.toUpperCase()}
          </span>
        )}
        <span className={styles.nickname}>{user.nickname}</span>
        <ChevronDownIcon />
      </button>
      {open && (
        <div className={styles.dropdown}>
          <button type="button" className={styles.item} disabled>
            Профіль
          </button>
          {/* A moderator is not a reader and has no operations (ТЗ 4.1.1-07). */}
          {user.role === 'reader' && (
            <Link to="/transactions" className={styles.item} onClick={() => setOpen(false)}>
              Історія операцій
            </Link>
          )}
          <button type="button" className={styles.item} onClick={handleLogout} disabled={loggingOut}>
            {loggingOut ? 'Вихід…' : 'Вийти'}
          </button>
          {failed && (
            <p className={styles.error} role="alert">
              Не вдалося вийти. Спробуйте ще раз
            </p>
          )}
        </div>
      )}
    </div>
  )
}
