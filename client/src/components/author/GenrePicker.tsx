import { MAX_GENRES } from '@mataink/shared'
import type { GenreDto } from '@mataink/shared'
import styles from './AuthorUi.module.css'

interface GenrePickerProps {
  genres: GenreDto[]
  selected: number[]
  disabled?: boolean
  onToggle: (genreId: number) => void
}

/** Up to three genres of the handbook. When three are chosen the others stay disabled until one is removed. */
export function GenrePicker({ genres, selected, disabled = false, onToggle }: GenrePickerProps) {
  const full = selected.length >= MAX_GENRES
  return (
    <div className={styles.chips} role="group" aria-label="Жанри">
      {genres.map((genre) => {
        const on = selected.includes(genre.id)
        return (
          <button
            key={genre.id}
            type="button"
            className={`${styles.chip} ${on ? styles.chipOn : ''}`}
            aria-pressed={on}
            disabled={disabled || (full && !on)}
            onClick={() => onToggle(genre.id)}
          >
            {genre.name}
          </button>
        )
      })}
    </div>
  )
}
