import { useNavigate, useParams } from 'react-router'
import { characterCount, SYNOPSIS_MAX_LENGTH, TITLE_MAX_LENGTH } from '@mataink/shared'
import type { AuthorComicDetail } from '@mataink/shared'
import ui from '../components/author/AuthorUi.module.css'
import { CreditsEditor } from '../components/author/CreditsEditor.tsx'
import { GenrePicker } from '../components/author/GenrePicker.tsx'
import { ImageDropField } from '../components/author/ImageDropField.tsx'
import { StatusBadge } from '../components/author/StatusBadge.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { useAuthorComic } from '../features/author/hooks.ts'
import { AUTHOR_HOME, editComicPath, newEpisodePath } from '../features/author/paths.ts'
import { emptyProject } from '../features/author/projectForm.ts'
import type { ProjectValues } from '../features/author/projectForm.ts'
import { useStrayDropGuard } from '../features/author/useFileDrop.ts'
import { useProjectForm } from '../features/author/useProjectForm.ts'
import { useGenres } from '../features/catalog/hooks.ts'
import { ArrowLeftIcon } from '../components/icons.tsx'
import styles from './ProjectFormPage.module.css'

const initialOf = (comic: AuthorComicDetail): ProjectValues => ({
  title: comic.title,
  synopsis: comic.synopsis,
  genreIds: comic.genres.map((genre) => genre.id),
  credits: comic.credits.map((credit) => ({ name: credit.name, role: credit.role })),
})

interface ProjectFormProps {
  comic: AuthorComicDetail | null
  /** Called after a save of an existing project, to show its new cover. */
  onSaved?: () => void
}

function ProjectForm({ comic, onSaved }: ProjectFormProps) {
  const navigate = useNavigate()
  const genres = useGenres()
  const form = useProjectForm(comic?.id ?? null, comic ? initialOf(comic) : emptyProject())
  const locked = comic !== null && !comic.editable
  const busy = form.saving
  const disabled = locked || busy
  useStrayDropGuard()

  async function save(then: 'stay' | 'episode') {
    const id = await form.save()
    if (id === null) return
    if (then === 'episode') navigate(newEpisodePath(id))
    else if (comic) onSaved?.()
    else navigate(editComicPath(id), { replace: true })
  }

  return (
    <>
      <a
        href={AUTHOR_HOME}
        className={ui.back}
        onClick={(event) => {
          event.preventDefault()
          navigate(AUTHOR_HOME)
        }}
      >
        <ArrowLeftIcon /> До проєктів
      </a>
      <div className={ui.titleRow}>
        <h1 className={ui.title}>{comic ? 'Редагування проєкту' : 'Створення проєкту коміксу'}</h1>
        <StatusBadge status={comic?.status ?? 'draft'} />
      </div>

      <form
        className={ui.card}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save('stay')
        }}
      >
        {locked && (
          <p className={`${ui.banner} ${ui.bannerDanger}`} role="status">
            Проєкт можна редагувати лише доти, доки він є чернеткою й жоден його епізод не на модерації. Редагування
            опублікованого вмісту стане доступним пізніше.
          </p>
        )}
        <div className={styles.layout}>
          <ImageDropField
            currentUrl={comic?.coverUrl ?? null}
            file={form.cover}
            disabled={disabled}
            error={form.errors.cover}
            title="Перетягніть обкладинку сюди"
            hint="JPG, PNG або WebP, до 5 МБ"
            buttonLabel={comic?.coverUrl || form.cover ? 'Замінити обкладинку' : 'Завантажити обкладинку'}
            onFile={form.chooseCover}
            onProblem={form.reportCoverProblem}
          />

          <div>
            <div className={ui.field}>
              <label className={ui.label} htmlFor="project-title">
                Назва
              </label>
              <input
                id="project-title"
                className={`${ui.input} ${form.errors.title ? ui.invalid : ''}`}
                placeholder="Введіть назву коміксу…"
                value={form.values.title}
                disabled={disabled}
                aria-invalid={form.errors.title ? true : undefined}
                aria-describedby={form.errors.title ? 'project-title-error' : undefined}
                onChange={(event) => form.setTitle(event.target.value)}
              />
              {form.errors.title && (
                <p id="project-title-error" className={ui.error} role="alert">
                  {form.errors.title}
                </p>
              )}
              <span className={ui.counter}>
                {characterCount(form.values.title)}/{TITLE_MAX_LENGTH}
              </span>
            </div>

            <div className={ui.field}>
              <span className={ui.label} id="genres-label">
                Жанри (оберіть від 1 до 3)
              </span>
              {genres.status === 'error' && <ErrorMessage error={genres.error} onRetry={genres.retry} />}
              {genres.status === 'success' && (
                <GenrePicker
                  genres={genres.data}
                  selected={form.values.genreIds}
                  disabled={disabled}
                  onToggle={form.toggleGenre}
                />
              )}
              {form.errors.genreIds && (
                <p className={ui.error} role="alert">
                  {form.errors.genreIds}
                </p>
              )}
            </div>

            <div className={ui.field}>
              <label className={ui.label} htmlFor="project-synopsis">
                Анотація
              </label>
              <textarea
                id="project-synopsis"
                className={`${ui.textarea} ${form.errors.synopsis ? ui.invalid : ''}`}
                placeholder="Коротко опишіть сюжет…"
                value={form.values.synopsis}
                disabled={disabled}
                aria-invalid={form.errors.synopsis ? true : undefined}
                aria-describedby={form.errors.synopsis ? 'project-synopsis-error' : undefined}
                onChange={(event) => form.setSynopsis(event.target.value)}
              />
              {form.errors.synopsis && (
                <p id="project-synopsis-error" className={ui.error} role="alert">
                  {form.errors.synopsis}
                </p>
              )}
              <span className={ui.counter}>
                {characterCount(form.values.synopsis)}/{SYNOPSIS_MAX_LENGTH}
              </span>
            </div>

            <div className={ui.field}>
              <span className={ui.label}>Автори</span>
              <CreditsEditor
                credits={form.values.credits}
                disabled={disabled}
                error={form.errors.credits}
                onChange={form.setCredits}
              />
            </div>

            <p className={styles.note}>
              <span aria-hidden="true">ⓘ</span>
              Проєкт стане видимим у каталозі після схвалення першого епізоду модератором.
            </p>

            {form.formError && (
              <p className={`${ui.banner} ${ui.bannerDanger}`} role="alert">
                {form.formError}
              </p>
            )}

            <div className={ui.actions}>
              {form.saved && (
                <p className={styles.saved} role="status">
                  Проєкт збережено
                </p>
              )}
              <button type="submit" className={ui.button} disabled={disabled}>
                {busy ? `Збереження… ${Math.round(form.progress * 100)}%` : 'Зберегти проєкт'}
              </button>
              <button type="button" className={ui.buttonPrimary} disabled={disabled} onClick={() => void save('episode')}>
                Додати епізод
              </button>
            </div>
          </div>
        </div>
      </form>
    </>
  )
}

function EditProject({ comicId }: { comicId: number }) {
  const comic = useAuthorComic(comicId)
  if (comic.status === 'loading') return <p aria-busy="true">Завантаження…</p>
  if (comic.status === 'error') return <ErrorMessage error={comic.error} onRetry={comic.retry} />
  // The key restarts the form when another project is opened.
  return <ProjectForm key={comic.data.id} comic={comic.data} onSaved={comic.reload} />
}

/** Creating and editing a project (screen 4.16, ТЗ 4.1.2-11). */
export function ProjectFormPage() {
  const { comicId } = useParams()
  const id = comicId === undefined ? null : Number(comicId)
  return (
    <main className={ui.page}>
      {id === null ? <ProjectForm comic={null} /> : Number.isInteger(id) && id > 0 ? <EditProject comicId={id} /> : <p>Проєкт не знайдено.</p>}
    </main>
  )
}
