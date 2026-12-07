import type { AuthorPageDto } from '@mataink/shared'
import ui from './AuthorUi.module.css'
import styles from './EpisodeMedia.module.css'

interface PageGridProps {
  pages: AuthorPageDto[]
  editable: boolean
  onDelete: (page: AuthorPageDto) => void
  onDeleteAll: () => void
}

/** The pages of the episode as they are stored, in reading order, with a button to remove each of them. */
export function PageGrid({ pages, editable, onDelete, onDeleteAll }: PageGridProps) {
  return (
    <section aria-label="Сторінки епізоду">
      <div className={styles.pagesHeader}>
        <h3>Сторінки епізоду: {pages.length}</h3>
        {editable && pages.length > 0 && (
          <button type="button" className={ui.buttonLink} onClick={onDeleteAll}>
            Видалити всі
          </button>
        )}
      </div>
      {pages.length === 0 ? (
        <p className={ui.hint}>Сторінок ще немає. Завантажте архів CBZ або зображення.</p>
      ) : (
        <ul className={styles.pages}>
          {pages.map((page) => (
            <li key={page.id} className={styles.pageCell}>
              <img className={styles.pageImage} src={page.url} alt={`Сторінка ${page.pageNumber}`} loading="lazy" />
              <span className={styles.pageNumber}>{page.pageNumber}</span>
              {editable && (
                <button
                  type="button"
                  className={styles.pageRemove}
                  aria-label={`Видалити сторінку ${page.pageNumber}`}
                  onClick={() => onDelete(page)}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
