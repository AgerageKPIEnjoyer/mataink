import { Link, useSearchParams } from 'react-router'
import type { TransactionDto } from '@mataink/shared'
import { CoinChip } from '../components/finance/CoinChip.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { useAuth } from '../features/auth/useAuth.ts'
import { episodePath, withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import { useTransactions } from '../features/finance/hooks.ts'
import { useOpenTopUp } from '../features/finance/topUpContext.ts'
import {
  amountLabel,
  amountTone,
  formatLongDate,
  STATUS_LABELS,
  transactionDescription,
  TYPE_LABELS,
} from '../features/finance/transactions.ts'
import page from './Page.module.css'
import styles from './TransactionsPage.module.css'

function Row({ transaction }: { transaction: TransactionDto }) {
  const { comic, episode } = transaction
  const description = transactionDescription(transaction)
  return (
    <tr>
      <td className={styles.date}>{formatLongDate(transaction.createdAt)}</td>
      <td className={styles.type}>{TYPE_LABELS[transaction.type]}</td>
      <td className={styles.description}>
        {comic && episode ? <Link to={episodePath(comic.id, episode.number)}>{description}</Link> : description}
      </td>
      <td className={`${styles.amount} ${styles[amountTone(transaction)]}`}>{amountLabel(transaction.coins)}</td>
      <td className={styles.state}>
        <span className={`${styles.status} ${styles[transaction.status]}`}>{STATUS_LABELS[transaction.status]}</span>
      </td>
    </tr>
  )
}

/** The reader's own financial operations, newest first (screen 4.15, ТЗ 4.1.1-14). */
export function TransactionsPage() {
  const [params] = useSearchParams()
  const { page: pageNumber } = parseSearchParams(params)
  const transactions = useTransactions(pageNumber)
  const openTopUp = useOpenTopUp()
  const auth = useAuth()
  const reload = transactions.status === 'success' ? transactions.reload : undefined

  return (
    <main className={page.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Історія транзакцій</h1>
        <div className={styles.balance}>
          {auth.status === 'authenticated' && <CoinChip coins={auth.user.balance} />}
          <button type="button" className={styles.topUp} onClick={() => openTopUp({ onClose: reload })}>
            Поповнити
          </button>
        </div>
      </header>

      <section className={styles.card}>
        {transactions.status === 'loading' && (
          <p className={styles.empty} aria-busy="true">
            Завантаження…
          </p>
        )}
        {transactions.status === 'error' && <ErrorMessage error={transactions.error} onRetry={transactions.retry} />}
        {transactions.status === 'success' &&
          (transactions.data.items.length === 0 ? (
            <p className={styles.empty}>
              {transactions.data.total === 0 ? 'Операцій ще не було.' : 'На цій сторінці операцій немає.'}
            </p>
          ) : (
            <table className={styles.table}>
              <caption className="visually-hidden">Ваші фінансові операції</caption>
              <thead>
                <tr>
                  <th scope="col">Дата</th>
                  <th scope="col">Тип</th>
                  <th scope="col">Опис</th>
                  <th scope="col" className={styles.amountHead}>
                    Сума
                  </th>
                  <th scope="col">Статус</th>
                </tr>
              </thead>
              <tbody>
                {transactions.data.items.map((transaction) => (
                  <Row key={transaction.id} transaction={transaction} />
                ))}
              </tbody>
            </table>
          ))}
        {transactions.status === 'success' && (
          <Pagination
            page={transactions.data.page}
            totalPages={transactions.data.totalPages}
            hrefFor={(next) => withPage(params, next)}
          />
        )}
      </section>
    </main>
  )
}
