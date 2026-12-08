import { useAuthorStats } from '../../features/author/cabinetHooks.ts'
import { countLabel } from '../../features/author/salesReport.ts'
import { formatViews } from '../../features/catalog/format.ts'
import cabinet from '../../pages/AuthorCabinetPage.module.css'
import { ErrorMessage } from '../ErrorMessage.tsx'
import styles from './CabinetTabs.module.css'

/** «Статистика» (ТЗ 4.1.2-13). */
export function StatisticsTab() {
  const stats = useAuthorStats()
  return (
    <section className={cabinet.section} aria-labelledby="statistics">
      <h2 id="statistics" className={cabinet.sectionTitle}>
        Статистика
      </h2>
      {stats.status === 'loading' && (
        <p className={cabinet.empty} aria-busy="true">
          Завантаження…
        </p>
      )}
      {stats.status === 'error' && <ErrorMessage error={stats.error} onRetry={stats.retry} />}
      {stats.status === 'success' && (
        <dl className={styles.cards}>
          <div className={styles.card}>
            <dt>Додано до бібліотеки</dt>
            <dd>{countLabel(stats.data.libraryUsers)}</dd>
          </div>
          <div className={styles.card}>
            <dt>Всього переглядів</dt>
            <dd title={countLabel(stats.data.totalViews)}>{formatViews(stats.data.totalViews)}</dd>
          </div>
        </dl>
      )}
    </section>
  )
}
