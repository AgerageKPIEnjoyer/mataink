// Shared page header (screen 4.1 for a guest; 4.7 for a reader; 4.11 and 4.18 for a moderator).
// Search, "Монети" and the bell have no behaviour yet.
import { Link } from 'react-router'
import { useAuth } from '../features/auth/useAuth.ts'
import { BellIcon, SearchIcon } from './icons.tsx'
import { UserMenu } from './UserMenu.tsx'
import styles from './Header.module.css'

function GuestActions() {
  return (
    <>
      <button type="button" className={styles.coins}>
        <span className={styles.coinMark} aria-hidden="true">
          ₴
        </span>
        Монети
      </button>
      <Link to="/login" className={styles.loginButton}>
        Увійти
      </Link>
      <Link to="/register" className={styles.registerButton}>
        Реєстрація
      </Link>
    </>
  )
}

function UserActions() {
  const auth = useAuth()
  if (auth.status !== 'authenticated') return null

  return (
    <>
      {/* A moderator is not a reader and has no balance (ТЗ 4.1.2-23). */}
      {auth.user.role === 'reader' && (
        <span className={styles.balance} title="Баланс монет">
          <span className={styles.balanceMark} aria-hidden="true">
            $
          </span>
          {auth.user.balance} C
        </span>
      )}
      <button type="button" className={styles.bell} aria-label="Сповіщення">
        <BellIcon />
      </button>
      <UserMenu user={auth.user} onLogout={auth.logout} />
    </>
  )
}

export function Header() {
  const { status } = useAuth()

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.logo}>
        MataInk
      </Link>
      <form role="search" className={styles.search} onSubmit={(event) => event.preventDefault()}>
        <input type="search" className={styles.searchInput} placeholder="Пошук коміксів..." aria-label="Пошук коміксів" />
        <span className={styles.searchIcon}>
          <SearchIcon />
        </span>
      </form>
      {/* Empty while the session is being restored, so a logged-in user never sees the guest buttons. */}
      <nav className={styles.actions}>
        {status === 'guest' && <GuestActions />}
        {status === 'authenticated' && <UserActions />}
      </nav>
    </header>
  )
}
