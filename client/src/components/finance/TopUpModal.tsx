// The top-up window (screen 4.8). A guest sees the price list only and is invited to log in (ТЗ 4.1.4-02).
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { PAYMENT_METHODS } from '@mataink/shared'
import type { CoinPackagesResponse, PaymentMethod } from '@mataink/shared'
import { useAuth } from '../../features/auth/useAuth.ts'
import { useCoinPackages, useTopUp } from '../../features/finance/hooks.ts'
import { defaultPackageId, formatUah, packageSubtitle } from '../../features/finance/packages.ts'
import { canCloseTopUp, TIMEOUT_MESSAGE } from '../../features/finance/topUpFlow.ts'
import { ErrorMessage } from '../ErrorMessage.tsx'
import { Modal } from '../Modal.tsx'
import { CoinChip } from './CoinChip.tsx'
import styles from './TopUpModal.module.css'

const METHOD_LABELS: Record<PaymentMethod, string> = { google_pay: 'Google Pay', apple_pay: 'Apple Pay' }

interface TopUpModalProps {
  /** Coins the user is short of, when the window was opened from a purchase. */
  missing: number | undefined
  onClose: () => void
}

interface PackageListProps {
  data: CoinPackagesResponse
  /** Null: the list is only for looking at. */
  selected: number | null
  onSelect?: (packageId: number) => void
  disabled?: boolean
}

function PackageList({ data, selected, onSelect, disabled }: PackageListProps) {
  const rows = data.packages.map((item) => {
    const content = (
      <>
        <span className={styles.coin} aria-hidden="true">
          $
        </span>
        <span className={styles.packageText}>
          <span className={styles.coins}>
            {item.coins} C{item.popular && <span className={styles.popular}>Популярний</span>}
          </span>
          <span className={styles.subtitle}>{packageSubtitle(item, data.packages)}</span>
        </span>
        <span className={styles.price}>{formatUah(item.priceUah)}</span>
      </>
    )
    return onSelect ? (
      <label key={item.id} className={`${styles.package} ${item.id === selected ? styles.selected : ''}`}>
        {content}
        <input
          type="radio"
          name="coin-package"
          className={styles.radio}
          checked={item.id === selected}
          disabled={disabled}
          onChange={() => onSelect(item.id)}
        />
      </label>
    ) : (
      <div key={item.id} className={styles.package}>
        {content}
      </div>
    )
  })

  return (
    <fieldset className={styles.group}>
      <legend className={styles.legend}>{onSelect ? 'Оберіть пакет' : 'Пакети монет'}</legend>
      {rows}
    </fieldset>
  )
}

function GuestContent({ data, onClose }: { data: CoinPackagesResponse; onClose: () => void }) {
  const { pathname, search } = useLocation()
  const from = `${pathname}${search}`
  return (
    <>
      <PackageList data={data} selected={null} />
      <p className={styles.invite}>Щоб поповнити баланс, увійдіть або зареєструйтеся.</p>
      <div className={styles.buttons}>
        <Link to="/login" state={{ from }} className={styles.primary} onClick={onClose}>
          Увійти
        </Link>
        <Link to="/register" state={{ from }} className={styles.secondary} onClick={onClose}>
          Реєстрація
        </Link>
      </div>
    </>
  )
}

interface ReaderContentProps extends TopUpModalProps {
  data: CoinPackagesResponse
  balance: number
  topUp: ReturnType<typeof useTopUp>
}

function ReaderContent({ data, balance, missing, onClose, topUp }: ReaderContentProps) {
  const [packageId, setPackageId] = useState(() => defaultPackageId(data.packages, missing))
  const [method, setMethod] = useState<PaymentMethod>('google_pay')
  const [simulateFailure, setSimulateFailure] = useState(false)
  const { state, pay, reset } = topUp
  const chosen = data.packages.find((item) => item.id === packageId)

  if (state.step === 'waiting') {
    return (
      <div className={styles.result} role="status">
        <span className={styles.spinner} aria-hidden="true" />
        <p>Очікуємо підтвердження оплати…</p>
      </div>
    )
  }

  if (state.step === 'success') {
    return (
      <div className={styles.result} role="status">
        <p className={styles.success}>Баланс поповнено на {state.coins} C</p>
        <p>
          Поточний баланс: <CoinChip coins={balance} />
        </p>
        <button type="button" className={styles.primary} onClick={onClose}>
          Готово
        </button>
      </div>
    )
  }

  if (state.step === 'failed' || state.step === 'timeout') {
    return (
      <div className={styles.result} role="alert">
        <p className={state.step === 'failed' ? styles.failure : undefined}>
          {state.step === 'failed' ? state.message : TIMEOUT_MESSAGE}
        </p>
        <button type="button" className={styles.primary} onClick={reset}>
          {state.step === 'failed' ? 'Спробувати ще раз' : 'Новий платіж'}
        </button>
        <button type="button" className={styles.secondary} onClick={onClose}>
          Закрити
        </button>
      </div>
    )
  }

  const busy = state.step === 'creating'
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (chosen) void pay({ packageId: chosen.id, method }, data.paymentMode, simulateFailure)
      }}
    >
      <p className={styles.balance}>
        Поточний баланс: <CoinChip coins={balance} />
      </p>
      {missing !== undefined && <p className={styles.missing}>Для купівлі не вистачає {missing} C.</p>}

      <PackageList data={data} selected={packageId} onSelect={setPackageId} disabled={busy} />

      <fieldset className={styles.group}>
        <legend className={styles.methodLegend}>Спосіб оплати</legend>
        <div className={styles.methods}>
          {PAYMENT_METHODS.map((value) => (
            <label key={value} className={`${styles.method} ${value === method ? styles.methodSelected : ''}`}>
              <input
                type="radio"
                name="payment-method"
                className="visually-hidden"
                checked={value === method}
                disabled={busy}
                onChange={() => setMethod(value)}
              />
              {METHOD_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      {chosen && (
        <p className={styles.summary}>
          <span>Ви отримаєте: {chosen.coins} C</span>
          <strong>Разом: {formatUah(chosen.priceUah)}</strong>
        </p>
      )}

      {data.paymentMode === 'sandbox' && (
        <div className={styles.sandbox}>
          <strong>Тестовий режим</strong>
          <span>Справжні кошти не списуються.</span>
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={simulateFailure}
              disabled={busy}
              onChange={(event) => setSimulateFailure(event.target.checked)}
            />
            Імітувати помилку оплати
          </label>
        </div>
      )}

      {state.step === 'idle' && state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}

      <button type="submit" className={styles.primary} disabled={busy || !chosen}>
        {busy ? 'Створення платежу…' : 'Сплатити'}
      </button>
      <p className={styles.secure}>Безпечна оплата із шифруванням</p>
    </form>
  )
}

export function TopUpModal({ missing, onClose }: TopUpModalProps) {
  const auth = useAuth()
  const packages = useCoinPackages()
  const topUp = useTopUp()

  return (
    <Modal title="Поповнення балансу" onClose={onClose} closable={canCloseTopUp(topUp.state)}>
      {(packages.status === 'loading' || auth.status === 'loading') && (
        <p className={styles.loading} aria-busy="true">
          Завантаження…
        </p>
      )}
      {packages.status === 'error' && <ErrorMessage error={packages.error} onRetry={packages.retry} />}
      {packages.status === 'success' && auth.status === 'guest' && <GuestContent data={packages.data} onClose={onClose} />}
      {packages.status === 'success' &&
        auth.status === 'authenticated' &&
        // A moderator is not a reader (ТЗ 4.1.2-23); no button opens this window for one.
        (auth.user.role === 'reader' ? (
          <ReaderContent
            data={packages.data}
            balance={auth.user.balance}
            missing={missing}
            onClose={onClose}
            topUp={topUp}
          />
        ) : (
          <p className={styles.invite}>Обліковий запис модератора не поповнює баланс.</p>
        ))}
    </Modal>
  )
}
