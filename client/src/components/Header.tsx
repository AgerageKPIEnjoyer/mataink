// Shared page header (screen 4.1 for a guest; 4.7 for a reader; 4.11 and 4.18 for a moderator).
// «Монети» and the balance open the top-up window; the bell shows the unread counter to every signed-in user.
import { Link } from 'react-router'
import { useAuth } from '../features/auth/useAuth.ts'
import { useOpenTopUp } from '../features/finance/topUpContext.ts'
import { MODERATION_HOME } from '../features/moderation/moderation.ts'
import { HeaderSearch } from './HeaderSearch.tsx'
import { NotificationBell } from './notifications/NotificationBell.tsx'
import { UserMenu } from './UserMenu.tsx'
import styles from './Header.module.css'

function GuestActions() {
  const openTopUp = useOpenTopUp()
  return (
    <>
      <button type="button" className={styles.coins} onClick={() => openTopUp()}>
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
  const openTopUp = useOpenTopUp()
  if (auth.status !== 'authenticated') return null

  return (
    <>
      {/* A moderator is not a reader and has no balance (ТЗ 4.1.2-23). */}
      {auth.user.role === 'reader' && (
        <button
          type="button"
          className={styles.balance}
          title="Поповнити баланс"
          aria-label={`Баланс: ${auth.user.balance} C. Поповнити`}
          onClick={() => openTopUp()}
        >
          <span className={styles.balanceMark} aria-hidden="true">
            $
          </span>
          {auth.user.balance} C
          <span className={styles.balanceAdd} aria-hidden="true">
            +
          </span>
        </button>
      )}
      <NotificationBell />
      <UserMenu user={auth.user} onLogout={auth.logout} />
    </>
  )
}

export function Header() {
  const auth = useAuth()
  const { status } = auth
  // A moderator works in the queue: the logo leads there, and there is no catalog to search.
  const isModerator = auth.status === 'authenticated' && auth.user.role === 'moderator'

  return (
    <header className={styles.header}>
      <Link to={isModerator ? MODERATION_HOME : '/'} className={styles.logo}>
        MataInk
      </Link>
      {!isModerator && <HeaderSearch />}
      {/* Empty while the session is being restored, so a logged-in user never sees the guest buttons. */}
      <nav className={styles.actions}>
        {status === 'guest' && <GuestActions />}
        {status === 'authenticated' && <UserActions />}
      </nav>
    </header>
  )
}
