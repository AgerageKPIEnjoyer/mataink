import { useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { searchPath } from '../features/catalog/paths.ts'
import { changeSearch, parseSearchParams } from '../features/catalog/searchParams.ts'
import type { SearchState } from '../features/catalog/searchParams.ts'
import { SearchIcon } from './icons.tsx'
import styles from './Header.module.css'

const EMPTY_SEARCH: SearchState = { q: '', genre: null, sort: 'newest', page: 1 }

function SearchForm({ initial, onSearch }: { initial: string; onSearch: (text: string) => void }) {
  const [text, setText] = useState(initial)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    onSearch(text)
  }

  return (
    <form role="search" className={styles.search} onSubmit={handleSubmit}>
      <input
        type="search"
        name="q"
        className={styles.searchInput}
        placeholder="Пошук коміксів..."
        aria-label="Пошук коміксів"
        value={text}
        maxLength={100}
        onChange={(event) => setText(event.target.value)}
      />
      <button type="submit" className={styles.searchButton} aria-label="Шукати">
        <SearchIcon />
      </button>
    </form>
  )
}

/**
 * The search field of the header. It opens the search page with the text; on the search page it keeps the chosen
 * genre and shows the text of the address.
 */
export function HeaderSearch() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const current = pathname === '/search' ? parseSearchParams(params) : EMPTY_SEARCH

  // The key creates the field anew when the address changes the text, for example after «Очистити все».
  return (
    <SearchForm
      key={current.q}
      initial={current.q}
      onSearch={(text) => navigate(searchPath(changeSearch(current, { q: text })))}
    />
  )
}
