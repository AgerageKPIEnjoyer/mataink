import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { AUTHOR_MESSAGES, characterCount, TITLE_MAX_LENGTH } from '@mataink/shared'
import type { AuthorEpisodeDetail, AuthorPageDto } from '@mataink/shared'
import { deleteAllPages, deletePage, setPreview } from '../api/authorApi.ts'
import ui from '../components/author/AuthorUi.module.css'
import { ConfirmModal } from '../components/author/ConfirmModal.tsx'
import media from '../components/author/EpisodeMedia.module.css'
import { PageGrid } from '../components/author/PageGrid.tsx'
import { StatusBadge } from '../components/author/StatusBadge.tsx'
import { UploadDropZone } from '../components/author/UploadDropZone.tsx'
import { UploadQueueList } from '../components/author/UploadQueueList.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { ArrowLeftIcon } from '../components/icons.tsx'
import { messageOf, useAuthorComic, useAuthorEpisode, useKeptResource, useUploadQueue } from '../features/author/hooks.ts'
import { AUTHOR_HOME, editEpisodePath } from '../features/author/paths.ts'
import { publishAtMaxLocal } from '../features/author/episodeForm.ts'
import { planSingleDrop } from '../features/author/fileDrop.ts'
import { validateCover } from '../features/author/projectForm.ts'
import { useEpisodeForm } from '../features/author/useEpisodeForm.ts'
import { useFileDrop, useStrayDropGuard } from '../features/author/useFileDrop.ts'
import { formatDate } from '../features/catalog/format.ts'
import styles from './EpisodeFormPage.module.css'

interface EpisodeFormProps {
  comicId: number
  comicTitle: string
  episode: AuthorEpisodeDetail | null
  reload: () => void
}

function EpisodeForm({ comicId, comicTitle, episode, reload }: EpisodeFormProps) {
  const navigate = useNavigate()
  const form = useEpisodeForm(comicId, episode)
  const queue = useUploadQueue(episode?.id ?? null, reload)
  const previewInput = useRef<HTMLInputElement>(null)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [confirm, setConfirm] = useState<'all' | AuthorPageDto | { replaceWith: File[] } | null>(null)

  const mode = episode?.editMode ?? 'full'
  const fullyEditable = mode === 'full'
  const priceEditable = mode !== 'read_only'
  const paid = form.values.accessType === 'paid'
  const busy = form.busy !== null
  const issues = episode?.submitIssues ?? []
  const pageCount = episode?.pages.length ?? 0
  // The furthest date the picker offers; fixed when the form opens.
  const [publishAtMax] = useState(() => publishAtMaxLocal())

  async function saveDraft() {
    const id = await form.saveDraft()
    if (id === null) return
    if (!episode) navigate(editEpisodePath(id), { replace: true })
    else reload()
  }

  async function submit() {
    if (await form.submit()) navigate(AUTHOR_HOME)
    else reload()
  }

  // Why the media cannot be changed now, shown in place of the usual hint of the drop zone.
  const uploadDisabledReason = !episode
    ? 'Спочатку збережіть чернетку, і тоді можна буде завантажувати файли.'
    : mode === 'price_only'
      ? AUTHOR_MESSAGES.publishedPriceOnly
      : mode === 'read_only'
        ? AUTHOR_MESSAGES.episodeReadOnly
        : undefined
  useStrayDropGuard()
  const previewDrop = useFileDrop({
    disabled: !episode || !fullyEditable || previewBusy,
    onFiles(files) {
      const plan = planSingleDrop(files)
      if ('error' in plan) setMediaError(plan.error)
      else void choosePreview(plan.file)
    },
  })

  async function choosePreview(file: File) {
    const problem = validateCover(file)
    if (problem || !episode) {
      setMediaError(problem)
      return
    }
    setMediaError(null)
    setPreviewBusy(true)
    try {
      await setPreview(episode.id, file)
      reload()
    } catch (error) {
      setMediaError(messageOf(error))
    } finally {
      setPreviewBusy(false)
    }
  }

  function chosenFiles(files: File[]) {
    const hasArchive = files.some((file) => /\.cbz$/i.test(file.name))
    // An archive replaces every page, so the author is asked first when there is something to lose.
    if (hasArchive && pageCount > 0) setConfirm({ replaceWith: files })
    else queue.addFiles(files)
  }

  async function confirmed() {
    // A failed request is shown by the window itself (an ApiError carries the message of the server).
    if (confirm === 'all' && episode) await deleteAllPages(episode.id)
    else if (confirm && typeof confirm === 'object' && 'pageNumber' in confirm && episode) await deletePage(episode.id, confirm.id)
    else if (confirm && typeof confirm === 'object' && 'replaceWith' in confirm) queue.addFiles(confirm.replaceWith)
    setConfirm(null)
    reload()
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
        <ArrowLeftIcon /> Назад до епізодів
      </a>
      <div className={ui.titleRow}>
        <div>
          <h1 className={ui.title}>{episode ? `Епізод ${episode.number}` : 'Додати епізод'}</h1>
          <p className={ui.subtitle}>Проєкт: {comicTitle}</p>
        </div>
        {episode && <StatusBadge status={episode.status} />}
      </div>

      <form
        className={ui.card}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void saveDraft()
        }}
      >
        {episode?.lastVerdict && (
          <div className={`${ui.banner} ${styles.verdict} ${episode.lastVerdict.action === 'rejected' ? ui.bannerDanger : ''}`} role="status">
            <div>
              <strong>
                {episode.lastVerdict.action === 'rejected' ? 'Модератор відхилив епізод' : 'Модератор повернув епізод на доопрацювання'}{' '}
                ({formatDate(episode.lastVerdict.createdAt)})
              </strong>
              {episode.lastVerdict.comment}
            </div>
          </div>
        )}
        {mode === 'price_only' && <p className={ui.banner}>{AUTHOR_MESSAGES.publishedPriceOnly}</p>}
        {mode === 'read_only' && <p className={ui.banner}>{AUTHOR_MESSAGES.episodeReadOnly}</p>}

        <div className={styles.columns}>
          <section aria-labelledby="meta-title">
            <h2 id="meta-title" className={styles.heading}>
              Метадані
            </h2>

            <div className={ui.field}>
              <label className={ui.label} htmlFor="episode-title">
                Назва
              </label>
              <input
                id="episode-title"
                className={`${ui.input} ${form.errors.title ? ui.invalid : ''}`}
                placeholder="Введіть назву епізоду…"
                value={form.values.title}
                disabled={!fullyEditable || busy}
                aria-invalid={form.errors.title ? true : undefined}
                aria-describedby={form.errors.title ? 'episode-title-error' : undefined}
                onChange={(event) => form.setTitle(event.target.value)}
              />
              {form.errors.title && (
                <p id="episode-title-error" className={ui.error} role="alert">
                  {form.errors.title}
                </p>
              )}
              <span className={ui.counter}>
                {characterCount(form.values.title)}/{TITLE_MAX_LENGTH}
              </span>
            </div>

            <div className={ui.field}>
              <span className={ui.label}>Прев’ю</span>
              <div className={`${media.previewRow} ${previewDrop.active ? media.previewRowActive : ''}`} {...previewDrop.props}>
                {episode?.previewUrl && <img className={media.previewImage} src={episode.previewUrl} alt="Прев’ю епізоду" />}
                <input
                  ref={previewInput}
                  type="file"
                  hidden
                  accept=".jpg,.jpeg,.png,.webp"
                  onChange={(event) => {
                    const chosen = event.target.files?.[0]
                    if (chosen) void choosePreview(chosen)
                    event.target.value = ''
                  }}
                />
                <button
                  type="button"
                  className={ui.button}
                  disabled={!episode || !fullyEditable || previewBusy}
                  onClick={() => previewInput.current?.click()}
                >
                  {previewBusy ? 'Завантаження…' : episode?.previewUrl ? 'Замінити прев’ю' : 'Завантажити прев’ю'}
                </button>
                <span className={ui.hint}>Прев’ю: JPG, PNG або WebP, до 5 МБ. Файл можна перетягнути сюди</span>
              </div>
              {!episode && <p className={ui.hint}>Файли можна завантажувати після збереження чернетки.</p>}
            </div>
          </section>

          <section aria-labelledby="media-title">
            <h2 id="media-title" className={styles.heading}>
              Завантаження медіа
            </h2>
            <UploadDropZone
              disabled={!episode || !fullyEditable}
              disabledReason={uploadDisabledReason}
              onFiles={chosenFiles}
            />
            <UploadQueueList
              state={queue.state}
              rejected={queue.rejected}
              onCancel={queue.cancel}
              onRetry={queue.retry}
              onSkip={queue.skip}
              onCancelRest={queue.cancelRest}
              onClear={queue.clearFinished}
            />
            {mediaError && (
              <p className={ui.error} role="alert">
                {mediaError}
              </p>
            )}
            {episode && (
              <PageGrid
                pages={episode.pages}
                editable={fullyEditable}
                onDelete={(page) => setConfirm(page)}
                onDeleteAll={() => setConfirm('all')}
              />
            )}

            <h3 className={media.queueTitle} style={{ marginTop: 32 }}>
              Налаштування доступу
            </h3>
            <div className={ui.field}>
              <div className={styles.segmented} role="group" aria-label="Тип доступу">
                {(['free', 'paid'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={`${styles.segment} ${form.values.accessType === type ? styles.segmentOn : ''}`}
                    aria-pressed={form.values.accessType === type}
                    disabled={!priceEditable || busy}
                    onClick={() => form.setAccess(type)}
                  >
                    {type === 'free' ? 'Безкоштовний' : 'Платний'}
                  </button>
                ))}
              </div>
              {form.errors.accessType && (
                <p className={ui.error} role="alert">
                  {form.errors.accessType}
                </p>
              )}
            </div>

            <div className={styles.twoColumns}>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="episode-price">
                  Вартість
                </label>
                <div className={styles.priceBox}>
                  <input
                    id="episode-price"
                    className={`${ui.input} ${form.errors.price ? ui.invalid : ''}`}
                    inputMode="numeric"
                    placeholder={paid ? '10' : '—'}
                    value={paid ? form.values.price : ''}
                    disabled={!paid || !priceEditable || busy}
                    aria-invalid={form.errors.price ? true : undefined}
                    aria-describedby="episode-price-hint"
                    onChange={(event) => form.setPrice(event.target.value)}
                  />
                  <span className={styles.priceChip} aria-hidden="true">
                    C
                  </span>
                </div>
                <p id="episode-price-hint" className={form.errors.price ? ui.error : ui.hint} role={form.errors.price ? 'alert' : undefined}>
                  {form.errors.price ?? '1–100 C'}
                </p>
              </div>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="episode-publish-at">
                  Дата публікації (необов’язково)
                </label>
                <input
                  id="episode-publish-at"
                  type="datetime-local"
                  className={`${ui.input} ${form.errors.publishAt ? ui.invalid : ''}`}
                  value={form.values.publishAt}
                  max={publishAtMax}
                  disabled={!fullyEditable || busy}
                  aria-invalid={form.errors.publishAt ? true : undefined}
                  aria-describedby={form.errors.publishAt ? 'episode-publish-error' : undefined}
                  onChange={(event) => form.setPublishAt(event.target.value)}
                />
                {form.errors.publishAt && (
                  <p id="episode-publish-error" className={ui.error} role="alert">
                    {form.errors.publishAt}
                  </p>
                )}
                {!form.errors.publishAt && (
                  <p className={ui.hint}>
                    {fullyEditable ? 'Не пізніше ніж через 6 місяців від сьогодні' : 'Дату публікації вже не можна змінити'}
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>

        {fullyEditable && episode && issues.length > 0 && (
          <div className={ui.banner} role="status">
            <div>
              Щоб подати на модерацію:
              <ul className={ui.bannerList}>
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {form.formError && (
          <p className={`${ui.banner} ${ui.bannerDanger}`} role="alert">
            {form.formError}
          </p>
        )}

        <div className={ui.actions}>
          {form.saved && !form.busy && (
            <p role="status" style={{ margin: '0 auto 0 0', alignSelf: 'center', color: 'var(--color-success)', fontSize: 14 }}>
              Збережено
            </p>
          )}
          {priceEditable && (
            <button type="submit" className={ui.button} disabled={busy}>
              {form.busy === 'saving' ? 'Збереження…' : mode === 'full' ? 'Зберегти чернетку' : 'Зберегти вартість'}
            </button>
          )}
          {fullyEditable && (
            <button
              type="button"
              className={ui.buttonPrimary}
              disabled={busy || !episode || issues.length > 0}
              onClick={() => void submit()}
            >
              {form.busy === 'submitting' ? 'Надсилання…' : 'Подати на модерацію'}
            </button>
          )}
        </div>
      </form>

      {confirm === 'all' && (
        <ConfirmModal title="Видалити всі сторінки?" confirmLabel="Видалити" danger onConfirm={confirmed} onClose={() => setConfirm(null)}>
          Усі {pageCount} сторінок епізоду буде видалено. Це не можна скасувати.
        </ConfirmModal>
      )}
      {confirm && typeof confirm === 'object' && 'pageNumber' in confirm && (
        <ConfirmModal title={`Видалити сторінку ${confirm.pageNumber}?`} confirmLabel="Видалити" danger onConfirm={confirmed} onClose={() => setConfirm(null)}>
          Наступні сторінки зсунуться на одну вгору.
        </ConfirmModal>
      )}
      {confirm && typeof confirm === 'object' && 'replaceWith' in confirm && (
        <ConfirmModal title="Замінити сторінки архівом?" confirmLabel="Замінити" danger onConfirm={confirmed} onClose={() => setConfirm(null)}>
          Архів замінить усі {pageCount} сторінок епізоду, що вже завантажені. Старі сторінки зникнуть, коли архів буде
          успішно оброблено.
        </ConfirmModal>
      )}
    </>
  )
}

function NewEpisode({ comicId }: { comicId: number }) {
  const comic = useAuthorComic(comicId)
  if (comic.status === 'loading') return <p aria-busy="true">Завантаження…</p>
  if (comic.status === 'error') return <ErrorMessage error={comic.error} onRetry={comic.retry} />
  return <EpisodeForm comicId={comicId} comicTitle={comic.data.title} episode={null} reload={() => undefined} />
}

function EditEpisode({ episodeId }: { episodeId: number }) {
  const episode = useKeptResource(useAuthorEpisode(episodeId), `episode:${episodeId}`)
  if (episode.status === 'loading') return <p aria-busy="true">Завантаження…</p>
  if (episode.status === 'error') return <ErrorMessage error={episode.error} onRetry={episode.retry} />
  return <EpisodeForm key={episodeId} comicId={episode.data.comicId} comicTitle={episode.data.comicTitle} episode={episode.data} reload={episode.reload} />
}

const toId = (value: string | undefined): number | null => {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

/** Creating and editing an episode (screen 4.10, ТЗ 4.1.2-12 .. 4.1.2-14). */
export function EpisodeFormPage() {
  const { comicId, episodeId } = useParams()
  const comic = toId(comicId)
  const episode = toId(episodeId)
  return (
    <main className={ui.page}>
      {episode !== null ? <EditEpisode episodeId={episode} /> : comic !== null ? <NewEpisode comicId={comic} /> : <p>Епізод не знайдено.</p>}
    </main>
  )
}
