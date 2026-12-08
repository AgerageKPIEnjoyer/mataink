import { Link, useNavigate, useParams } from 'react-router'
import { characterCount, MODERATION_COMMENT_MAX_LENGTH, normalizeText, VERDICT_LABELS } from '@mataink/shared'
import type { ModerationEpisodeDetail } from '@mataink/shared'
import ui from '../components/author/AuthorUi.module.css'
import { ConfirmModal } from '../components/author/ConfirmModal.tsx'
import { StatusBadge } from '../components/author/StatusBadge.tsx'
import { Breadcrumbs } from '../components/Breadcrumbs.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { PageImage } from '../components/reader/PageImage.tsx'
import { useInspection, useVerdictForm } from '../features/moderation/hooks.ts'
import {
  CHECKLIST,
  dateAndTime,
  episodeSummary,
  MODERATION_HOME,
  numericDate,
  pagesCount,
  VERDICT_OPTIONS,
  verdictConsequence,
  worksCount,
} from '../features/moderation/moderation.ts'
import { pageLoading } from '../features/reader/readerState.ts'
import styles from './ModerationEpisodePage.module.css'

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  )
}

/** «Відомості про подання»: the episode and the project, whose metadata is moderated with it. */
function Submission({ detail, onImageError }: { detail: ModerationEpisodeDetail; onImageError: () => void }) {
  const { comic } = detail
  return (
    <section className={styles.panel} aria-labelledby="submission">
      <h2 id="submission" className={styles.panelTitle}>
        Відомості про подання
      </h2>
      {comic.status === 'draft' && (
        <p className={ui.banner}>Проєкт ще не опубліковано: перевірте також його анотацію, жанри, авторів і обкладинку.</p>
      )}
      <dl className={styles.facts}>
        <Fact label="Комікс">{comic.title}</Fact>
        <Fact label="Епізод">{episodeSummary(detail)}</Fact>
        <Fact label="Назва епізоду">{detail.title}</Fact>
        <Fact label="Автори">
          {comic.credits.map((credit, index) => (
            <span key={index} className={styles.line}>
              {credit.name} — {credit.role}
            </span>
          ))}
        </Fact>
        <Fact label="Обліковий запис">{comic.authorNickname}</Fact>
        <Fact label="Жанри">{comic.genres.map((genre) => genre.name).join(', ')}</Fact>
        <Fact label="Подано">{numericDate(detail.submittedAt)}</Fact>
        <Fact label="Дата публікації">
          {detail.publishAt ? dateAndTime(detail.publishAt) : 'Одразу після схвалення'}
        </Fact>
        <Fact label="Тип">Новий епізод</Fact>
        <Fact label="Анотація">
          <span className={styles.synopsis}>{comic.synopsis}</span>
        </Fact>
      </dl>
      <div className={styles.images}>
        {comic.coverUrl && (
          <figure>
            <a href={comic.coverUrl} target="_blank" rel="noreferrer">
              <img src={comic.coverUrl} alt="Обкладинка проєкту" onError={onImageError} />
            </a>
            <figcaption>Обкладинка</figcaption>
          </figure>
        )}
        {detail.previewUrl && (
          <figure>
            <a href={detail.previewUrl} target="_blank" rel="noreferrer">
              <img src={detail.previewUrl} alt="Превʼю епізоду" onError={onImageError} />
            </a>
            <figcaption>Превʼю епізоду</figcaption>
          </figure>
        )}
      </div>
    </section>
  )
}

function History({ detail }: { detail: ModerationEpisodeDetail }) {
  if (detail.history.length === 0) return null
  return (
    <div className={styles.history}>
      <h3 className={styles.subTitle}>Попередні вердикти</h3>
      <ol>
        {detail.history.map((record, index) => (
          <li key={index}>
            <p>
              <StatusBadge status={record.action} />{' '}
              <span className={ui.hint}>
                {numericDate(record.createdAt)}, {record.moderatorNickname}
              </span>
            </p>
            {record.comment && <p className={styles.comment}>{record.comment}</p>}
          </li>
        ))}
      </ol>
    </div>
  )
}

function Decision({ detail }: { detail: ModerationEpisodeDetail }) {
  const navigate = useNavigate()
  const form = useVerdictForm(detail, (flash) => navigate(MODERATION_HOME, { state: { flash } }))
  const length = characterCount(normalizeText(form.comment).trim())

  return (
    <section className={`${styles.panel} ${styles.decision}`} aria-labelledby="checklist">
      <h2 id="checklist" className={styles.panelTitle}>
        Контрольний список
      </h2>
      <ul className={styles.checklist}>
        {CHECKLIST.map((item) => (
          <li key={item}>
            <label>
              <input type="checkbox" /> {item}
            </label>
          </li>
        ))}
      </ul>

      <History detail={detail} />

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          form.review()
        }}
      >
        <fieldset className={styles.verdicts} aria-describedby={form.errors.verdict ? 'verdict-error' : undefined}>
          <legend className={styles.panelTitle}>Вердикт</legend>
          {VERDICT_OPTIONS.map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="verdict"
                value={option}
                checked={form.verdict === option}
                onChange={() => form.choose(option)}
              />{' '}
              {VERDICT_LABELS[option]}
            </label>
          ))}
        </fieldset>
        {form.errors.verdict && (
          <p id="verdict-error" className={ui.error} role="alert">
            {form.errors.verdict}
          </p>
        )}

        <div className={ui.field}>
          <label className={styles.commentLabel} htmlFor="comment">
            Коментар для автора (обов’язково для повернення та відхилення)
          </label>
          <textarea
            id="comment"
            className={`${ui.textarea} ${form.errors.comment ? ui.invalid : ''}`}
            placeholder="Вкажіть причину або необхідні доопрацювання…"
            value={form.comment}
            aria-invalid={Boolean(form.errors.comment)}
            aria-describedby={form.errors.comment ? 'comment-error' : undefined}
            onChange={(event) => form.type(event.target.value)}
          />
          <span className={ui.counter}>
            {length}/{MODERATION_COMMENT_MAX_LENGTH}
          </span>
          {form.errors.comment && (
            <p id="comment-error" className={ui.error} role="alert">
              {form.errors.comment}
            </p>
          )}
        </div>
        <button type="submit" className={`${ui.buttonPrimary} ${styles.submit}`}>
          Винести вердикт
        </button>
      </form>

      {form.pending && (
        <ConfirmModal
          title={`${VERDICT_LABELS[form.pending.verdict]}?`}
          confirmLabel="Підтвердити"
          danger={form.pending.verdict === 'reject'}
          onConfirm={form.confirm}
          onClose={form.dismiss}
        >
          {verdictConsequence(form.pending.verdict)} Вердикт не можна змінити.
        </ConfirmModal>
      )}
    </section>
  )
}

/** The inspection mode of one episode (screen 4.18, ТЗ 4.1.1-17, 4.1.3-16 .. 4.1.3-18). */
export function ModerationEpisodePage() {
  const { episodeId = '' } = useParams()
  const { resource, detail, reportImageError, refreshLinks } = useInspection(Number(episodeId))

  if (!detail) {
    return (
      <main className={ui.page}>
        {resource.status === 'error' ? (
          resource.error.status === 404 ? (
            <>
              <h1 className={ui.title}>Подання не знайдено</h1>
              <p>Цей епізод не чекає на вердикт. Можливо, його вже перевірено або автор його видалив.</p>
              <p>
                <Link to={MODERATION_HOME}>Повернутися до черги</Link>
              </p>
            </>
          ) : (
            <ErrorMessage error={resource.error} onRetry={resource.retry} />
          )
        ) : (
          <p className={ui.hint} aria-busy="true">
            Завантаження…
          </p>
        )}
      </main>
    )
  }

  const name = `${detail.comic.title} — Епізод ${detail.number}`
  return (
    <main className={styles.page}>
      <div className={styles.top}>
        <Breadcrumbs items={[{ label: 'Модерація', to: MODERATION_HOME }, { label: name }]} />
        <span className={ui.hint}>Черга: {worksCount(detail.queueSize)}</span>
      </div>
      <h1 className="visually-hidden">{name}</h1>
      <div className={styles.columns}>
        <Submission detail={detail} onImageError={reportImageError} />

        <section className={`${styles.panel} ${styles.viewerPanel}`} aria-labelledby="content">
          <h2 id="content" className={styles.panelTitle}>
            Інспекція контенту ({pagesCount(detail.pages.length)})
          </h2>
          {/* Focusable, so that it can be scrolled with the keyboard. */}
          <div className={styles.viewer} tabIndex={0} role="region" aria-label="Сторінки епізоду">
            {detail.pages.map((page, index) => (
              <figure key={page.pageNumber} className={styles.sheet}>
                <PageImage
                  url={page.url}
                  alt={`${name}, сторінка ${page.pageNumber}`}
                  loading={pageLoading(index)}
                  highPriority={index === 0}
                  onError={reportImageError}
                  onRetry={() => void refreshLinks()}
                />
                <figcaption>
                  {page.pageNumber} / {detail.pages.length}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <Decision key={detail.episodeId} detail={detail} />
      </div>
    </main>
  )
}
