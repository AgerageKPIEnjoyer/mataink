import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ComicSort, GenreDto } from '@mataink/shared'
import type { SearchState } from '../features/catalog/searchParams.ts'
import { CloseIcon, SearchIcon } from './icons.tsx'
import styles from './SearchPanel.module.css'

const SORT_LABELS: Record<ComicSort, string> = {
  relevance: 'За релевантністю',
  newest: 'За новизною',
  popular: 'За популярністю',
}

interface SearchPanelProps {
  state: SearchState
  genres: GenreDto[]
  onChange: (change: Partial<Pick<SearchState, 'q' | 'genre' | 'sort'>>) => void
  onClear: () => void
}

/** Text, genre and sort of the search (screen 4.4). The text is applied with «Шукати»; genre and sort at once. */
export function SearchPanel({ state, genres, onChange, onClear }: SearchPanelProps) {
  const [text, setText] = useState(state.q)
  const genre = genres.find((item) => item.id === state.genre)
  const sorts: ComicSort[] = state.q === '' ? ['newest', 'popular'] : ['relevance', 'newest', 'popular']
  const hasFilters = state.q !== '' || state.genre !== null || state.sort !== (state.q === '' ? 'newest' : 'relevance')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    onChange({ q: text })
  }

  return (
    <section className={styles.panel} aria-label="Пошук та фільтри">
      <form role="search" className={styles.queryRow} onSubmit={handleSubmit}>
        <div className={styles.queryField}>
          <span className={styles.queryIcon}>
            <SearchIcon />
          </span>
          <input
            type="search"
            name="q"
            className={styles.queryInput}
            placeholder="Назва, автор або слово з анотації"
            aria-label="Пошуковий запит"
            maxLength={100}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {text !== '' && (
            <button
              type="button"
              className={styles.clearText}
              aria-label="Очистити запит"
              onClick={() => {
                setText('')
                onChange({ q: '' })
              }}
            >
              <CloseIcon />
            </button>
          )}
        </div>
        <button type="submit" className={styles.submit}>
          Шукати
        </button>
      </form>

      <div className={styles.filters}>
        <label className={styles.filter}>
          <span className={styles.filterLabel}>Жанр</span>
          <select
            name="genre"
            className={styles.select}
            value={state.genre ?? ''}
            onChange={(event) => onChange({ genre: event.target.value === '' ? null : Number(event.target.value) })}
          >
            <option value="">Усі жанри</option>
            {genres.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.filter}>
          <span className={styles.filterLabel}>Сортувати за</span>
          <select
            name="sort"
            className={styles.select}
            value={state.sort}
            onChange={(event) => onChange({ sort: event.target.value as ComicSort })}
          >
            {sorts.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </option>
            ))}
          </select>
        </label>
        {genre && (
          <div className={styles.active}>
            <span className={styles.filterLabel}>Активний фільтр</span>
            <span className={styles.chip}>
              {genre.name}
              <button type="button" className={styles.chipRemove} aria-label={`Прибрати жанр ${genre.name}`} onClick={() => onChange({ genre: null })}>
                <CloseIcon />
              </button>
            </span>
          </div>
        )}
        {hasFilters && (
          <button type="button" className={styles.clearAll} onClick={onClear}>
            Очистити все
          </button>
        )}
      </div>
    </section>
  )
}
