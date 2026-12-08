import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { UserDto } from '@mataink/shared'
import { ConfirmModal } from '../components/author/ConfirmModal.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { CoinChip } from '../components/finance/CoinChip.tsx'
import {
  BellIcon,
  BookIcon,
  ChevronRightIcon,
  GridIcon,
  LogoutIcon,
  ReceiptIcon,
  SettingsIcon,
} from '../components/icons.tsx'
import { useAuth } from '../features/auth/useAuth.ts'
import { AUTHOR_HOME } from '../features/author/paths.ts'
import { useOpenTopUp } from '../features/finance/topUpContext.ts'
import { MODERATION_HOME } from '../features/moderation/moderation.ts'
import { badgeText, bellLabel } from '../features/notifications/notifications.ts'
import { useNotifications } from '../features/notifications/notificationsContext.ts'
import { NOTIFICATIONS_HOME } from '../features/notifications/paths.ts'
import { PROFILE_SETTINGS } from '../features/profile/paths.ts'
import { memberSinceLabel, profileView } from '../features/profile/profileView.ts'
import { useProfileActions } from '../features/profile/useProfileActions.ts'
import styles from './ProfilePage.module.css'

interface RowLinkProps {
  to: string
  icon: ReactNode
  children: ReactNode
  /** Replaces the visible text for screen readers. */
  label?: string
}

function RowLink({ to, icon, children, label }: RowLinkProps) {
  return (
    <Link to={to} className={styles.row} aria-label={label}>
      {icon}
      <span className={styles.rowLabel}>{children}</span>
      <ChevronRightIcon />
    </Link>
  )
}

/** A part that is not built yet: visible, but not a link. */
function RowLater({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className={`${styles.row} ${styles.rowLater}`} aria-disabled="true">
      {icon}
      <span className={styles.rowLabel}>{children}</span>
      <span className={styles.later}>Буде доступно пізніше</span>
    </div>
  )
}

function Profile({ user }: { user: UserDto }) {
  const view = profileView(user)
  const openTopUp = useOpenTopUp()
  const { becomeAuthor, logout, loggingOut, logoutFailed } = useProfileActions()
  const [becoming, setBecoming] = useState(false)
  const { unreadCount } = useNotifications()
  const unread = badgeText(unreadCount)

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <Link to={PROFILE_SETTINGS} className={styles.gear} aria-label="Налаштування профілю" title="Налаштування">
          <SettingsIcon />
        </Link>

        <section className={styles.identity} aria-labelledby="profile-name">
          <Avatar url={user.avatarUrl} nickname={user.nickname} className={styles.avatar} />
          <div className={styles.nameRow}>
            <h1 id="profile-name" className={styles.name}>
              {user.nickname}
            </h1>
            <span className={styles.badge}>{view.badge}</span>
          </div>
          <p className={styles.nickname}>Нікнейм: {user.nickname}</p>
          <p className={styles.email}>{user.email}</p>
          <Link to={PROFILE_SETTINGS} className={styles.edit}>
            Редагувати
          </Link>
          <dl className={styles.since}>
            <dt>Учасник із</dt>
            <dd>{memberSinceLabel(user.memberSince)}</dd>
          </dl>
        </section>

        <div className={styles.sections}>
          {view.balance && (
            <div className={styles.balance}>
              <span className={styles.balanceLabel}>Баланс:</span>
              <CoinChip coins={user.balance} />
              <button type="button" className={styles.topUp} onClick={() => openTopUp()}>
                Поповнити
              </button>
            </div>
          )}
          {view.becomeAuthor && (
            <button type="button" className={styles.becomeAuthor} onClick={() => setBecoming(true)}>
              Стати автором
            </button>
          )}
          <nav className={styles.rows} aria-label="Розділи профілю">
            {view.library && <RowLater icon={<BookIcon />}>Бібліотека</RowLater>}
            {view.history && (
              <RowLink to="/transactions" icon={<ReceiptIcon />}>
                Історія транзакцій
              </RowLink>
            )}
            <RowLink to={NOTIFICATIONS_HOME} icon={<BellIcon />} label={bellLabel(unreadCount)}>
              Сповіщення
              {unread && (
                <span className={styles.count} aria-hidden="true">
                  {unread}
                </span>
              )}
            </RowLink>
            {view.authorCabinet && (
              <RowLink to={AUTHOR_HOME} icon={<GridIcon />}>
                Кабінет автора
              </RowLink>
            )}
            {view.moderationQueue && (
              <RowLink to={MODERATION_HOME} icon={<GridIcon />}>
                Черга модерації
              </RowLink>
            )}
          </nav>
          <div className={styles.footer}>
            {logoutFailed && (
              <p className={styles.error} role="alert">
                Не вдалося вийти. Спробуйте ще раз
              </p>
            )}
            <button type="button" className={styles.logout} onClick={logout} disabled={loggingOut}>
              <LogoutIcon />
              {loggingOut ? 'Вихід…' : 'Вийти'}
            </button>
          </div>
        </div>
      </div>

      {becoming && (
        <ConfirmModal
          title="Стати автором?"
          confirmLabel="Стати автором"
          onConfirm={async () => {
            await becomeAuthor()
            setBecoming(false)
          }}
          onClose={() => setBecoming(false)}
        >
          Ви зможете створювати проєкти та публікувати епізоди після перевірки модератором. Автором стають одразу й
          назавжди: цю дію не можна скасувати. Усі можливості читача залишаться.
        </ConfirmModal>
      )}
    </main>
  )
}

/** The signed-in user's own page (screen 4.7, ТЗ 4.1.1-07). */
export function ProfilePage() {
  const auth = useAuth()
  const { refreshUser } = auth

  // The balance may have changed elsewhere, and the avatar link may be old.
  useEffect(() => {
    refreshUser().catch(() => undefined)
  }, [refreshUser])

  return auth.status === 'authenticated' ? <Profile user={auth.user} /> : null
}
