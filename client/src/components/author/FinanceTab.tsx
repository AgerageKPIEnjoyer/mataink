import type { AuthorFinanceResponse } from '@mataink/shared'
import { useSalesReport } from '../../features/author/cabinetHooks.ts'
import { coinsLabel, countLabel } from '../../features/author/salesReport.ts'
import cabinet from '../../pages/AuthorCabinetPage.module.css'
import { ErrorMessage } from '../ErrorMessage.tsx'
import ui from './AuthorUi.module.css'
import styles from './CabinetTabs.module.css'

function SalesTable({ report }: { report: AuthorFinanceResponse }) {
  if (report.rows.length === 0) return <p className={cabinet.empty}>За цей період продажів не було.</p>
  return (
    <table className={styles.sales}>
      <caption className="visually-hidden">
        Продажі з {report.from} по {report.to}
      </caption>
      <thead>
        <tr>
          <th scope="col">Комікс</th>
          <th scope="col">Епізод</th>
          <th scope="col">Продажі</th>
          <th scope="col">Сума</th>
        </tr>
      </thead>
      <tbody>
        {report.rows.map((row) => (
          <tr key={row.episodeId}>
            <td className={styles.comic}>{row.comicTitle}</td>
            <td data-label="Епізод">
              <span title={row.episodeTitle}>Епізод {row.episodeNumber}</span>
            </td>
            <td data-label="Продажі">{countLabel(row.sales)}</td>
            <td data-label="Сума">{coinsLabel(row.coins)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={2}>
            Всього
          </th>
          <td data-label="Продажі">{countLabel(report.totalSales)}</td>
          <td data-label="Сума">{coinsLabel(report.totalCoins)}</td>
        </tr>
      </tfoot>
    </table>
  )
}

/** «Фінанси»: the earned coins and the sales of a period (ТЗ 4.1.4-09, 4.1.4-10). */
export function FinanceTab() {
  const { report, period, problem, choose } = useSalesReport()
  return (
    <section className={cabinet.section} aria-labelledby="finance">
      <div className={styles.head}>
        <h2 id="finance" className={cabinet.sectionTitle}>
          Фінанси
        </h2>
        {report.status === 'success' && <span className={styles.balance}>Баланс: {coinsLabel(report.data.balance)}</span>}
        <div className={styles.period}>
          {(['from', 'to'] as const).map((edge) => (
            <label key={edge}>
              {edge === 'from' ? 'Від' : 'До'}
              <input
                type="date"
                className={`${ui.input} ${problem ? ui.invalid : ''}`}
                value={period[edge]}
                aria-invalid={Boolean(problem)}
                aria-describedby={problem ? 'period-error' : undefined}
                onChange={(event) => choose({ [edge]: event.target.value })}
              />
            </label>
          ))}
        </div>
      </div>
      {problem && (
        <p id="period-error" className={ui.error} role="alert">
          {problem}
        </p>
      )}
      {report.status === 'loading' && (
        <p className={cabinet.empty} aria-busy="true">
          Завантаження…
        </p>
      )}
      {report.status === 'error' && <ErrorMessage error={report.error} onRetry={report.retry} />}
      {report.status === 'success' && <SalesTable report={report.data} />}
      <p className={styles.footnote}>Виведення коштів недоступне в цій версії.</p>
    </section>
  )
}
