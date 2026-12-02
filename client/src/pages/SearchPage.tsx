import { useNavigate, useSearchParams } from 'react-router'
import { Breadcrumbs } from '../components/Breadcrumbs.tsx'
import { ComicResults } from '../components/ComicResults.tsx'
import { SearchPanel } from '../components/SearchPanel.tsx'
import { useComicList, useGenres } from '../features/catalog/hooks.ts'
import { pluralize } from '../features/catalog/format.ts'
import { searchPath, withPage } from '../features/catalog/paths.ts'
import { changeSearch, parseSearchParams, toApiParams } from '../features/catalog/searchParams.ts'
import type { SearchState } from '../features/catalog/searchParams.ts'
import styles from './Page.module.css'

/** Search and filters on top, the results below (screens 4.4 and 4.12). The address holds the whole state. */
export function SearchPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const state = parseSearchParams(params)
  const genres = useGenres()
  const resource = useComicList(toApiParams(state))

  const change = (patch: Partial<Pick<SearchState, 'q' | 'genre' | 'sort'>>) =>
    navigate(searchPath(changeSearch(state, patch)))

  const count = (total: number) => `${total} ${pluralize(total, 'комікс', 'комікси', 'коміксів')}`

  return (
    <main className={styles.page}>
      <Breadcrumbs items={[{ label: 'Каталог', to: '/' }, { label: 'Пошук та фільтри' }]} />
      {/* The text field is created anew when the address changes the text. */}
      <SearchPanel
        key={state.q}
        state={state}
        genres={genres.status === 'success' ? genres.data : []}
        onChange={change}
        onClear={() => navigate('/search')}
      />
      <ComicResults
        resource={resource}
        heading={(total) => {
          const results = total === null ? 'Завантаження…' : count(total)
          return state.q === '' ? <h1>{results}</h1> : <h1>Результати за «{state.q}»: {results}</h1>
        }}
        emptyText="Нічого не знайдено. Спробуйте інший запит або жанр."
        hrefFor={(next) => withPage(params, next)}
      />
    </main>
  )
}
