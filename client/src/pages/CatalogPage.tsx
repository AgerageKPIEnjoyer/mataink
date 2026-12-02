import { useSearchParams } from 'react-router'
import { ComicResults } from '../components/ComicResults.tsx'
import { useComicList } from '../features/catalog/hooks.ts'
import { pluralize } from '../features/catalog/format.ts'
import { withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import styles from './Page.module.css'

/** The catalog: every published comic, newest first, 20 per page (screen 4.1). */
export function CatalogPage() {
  const [params] = useSearchParams()
  const { page } = parseSearchParams(params)
  const resource = useComicList({ sort: 'newest', page })

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Каталог коміксів</h1>
      <ComicResults
        resource={resource}
        heading={(total) =>
          total === null ? 'Завантаження…' : `${total} ${pluralize(total, 'комікс', 'комікси', 'коміксів')}`
        }
        emptyText="У каталозі поки немає коміксів."
        hrefFor={(next) => withPage(params, next)}
      />
    </main>
  )
}
