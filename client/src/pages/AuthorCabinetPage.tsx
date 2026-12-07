import { Fragment, useState } from 'react'
import { Link, useLocation } from 'react-router'
import type { AuthorComicItem, AuthorEpisodeItem } from '@mataink/shared'
import { deleteComic, deleteEpisode } from '../api/authorApi.ts'
import ui from '../components/author/AuthorUi.module.css'
import { ConfirmModal } from '../components/author/ConfirmModal.tsx'
import { ProjectChooser } from '../components/author/ProjectChooser.tsx'
import { StatusBadge } from '../components/author/StatusBadge.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { useAuthorComics } from '../features/author/hooks.ts'
import { editComicPath, editEpisodePath, newComicPath, newEpisodePath } from '../features/author/paths.ts'
import { episodeAfterDelete, episodeTitle } from '../features/author/cabinet.ts'
import styles from './AuthorCabinetPage.module.css'

type Target = { kind: 'comic'; comic: AuthorComicItem } | { kind: 'episode'; comic: AuthorComicItem; episode: AuthorEpisodeItem }

function DisabledAction({ children, title }: { children: string; title: string }) {
  return (
    <span className={`${styles.action} ${styles.actionOff}`} aria-disabled="true" title={title}>
      {children}
    </span>
  )
}

function ComicRow({
  comic,
  open,
  onToggle,
  onDelete,
}: {
  comic: AuthorComicItem
  open: boolean
  onToggle: () => void
  onDelete: () => void
}) {
  return (
    <tr className={styles.comicRow}>
      <td>
        <button type="button" className={styles.toggle} aria-expanded={open} onClick={onToggle}>
          <span className={`${styles.chevron} ${open ? '' : styles.chevronClosed}`} aria-hidden="true">
            ⌄
          </span>
          {comic.title}
        </button>
      </td>
      <td>
        <StatusBadge status={comic.status} />
      </td>
      <td>
        <div className={styles.actions}>
          {comic.editable ? (
            <Link className={styles.action} to={editComicPath(comic.id)}>
              Редагувати
            </Link>
          ) : (
            <DisabledAction title="Проєкт не можна редагувати: він опублікований або має епізод на модерації">
              Редагувати
            </DisabledAction>
          )}
          <Link className={styles.action} to={newEpisodePath(comic.id)}>
            Додати епізод
          </Link>
          <button type="button" className={`${styles.action} ${styles.danger}`} onClick={onDelete}>
            Видалити
          </button>
        </div>
      </td>
    </tr>
  )
}

function EpisodeRow({ episode, onDelete }: { episode: AuthorEpisodeItem; onDelete: () => void }) {
  return (
    <tr className={styles.episodeRow}>
      <td>
        {episodeTitle(episode)}
        {episode.lastVerdict?.comment && <span className={styles.verdictNote}>Коментар модератора: {episode.lastVerdict.comment}</span>}
      </td>
      <td>
        <div className={styles.statuses}>
          <StatusBadge status={episode.status} />
        </div>
      </td>
      <td>
        <div className={styles.actions}>
          {episode.editMode === 'read_only' ? (
            <DisabledAction title="Епізод на модерації або відхилений: редагування недоступне">Редагувати</DisabledAction>
          ) : (
            <Link className={styles.action} to={editEpisodePath(episode.id)}>
              {episode.editMode === 'price_only' ? 'Змінити вартість' : 'Редагувати'}
            </Link>
          )}
          <button type="button" className={`${styles.action} ${styles.danger}`} onClick={onDelete}>
            Видалити
          </button>
        </div>
      </td>
    </tr>
  )
}

/** «Мої комікси» of the author cabinet (screen 4.17, ТЗ 4.1.2-11 .. 4.1.2-14, 4.1.3-15). */
export function AuthorCabinetPage() {
  const comics = useAuthorComics()
  const { state } = useLocation() as { state: { flash?: string } | null }
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set())
  const [target, setTarget] = useState<Target | null>(null)
  const [choosing, setChoosing] = useState(false)

  const list = comics.status === 'success' ? comics.data.comics : []
  const toggle = (id: number) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  async function confirmDelete() {
    if (!target || comics.status !== 'success') return
    await (target.kind === 'comic' ? deleteComic(target.comic.id) : deleteEpisode(target.episode.id))
    setTarget(null)
    comics.reload()
  }

  return (
    <main className={ui.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Кабінет автора</h1>
        <div className={styles.headerActions}>
          <Link to={newComicPath} className={ui.buttonPrimary}>
            Створити проєкт
          </Link>
          {list.length === 1 && list[0] ? (
            <Link to={newEpisodePath(list[0].id)} className={ui.button}>
              Додати епізод
            </Link>
          ) : (
            <button
              type="button"
              className={ui.button}
              disabled={list.length === 0}
              title={list.length === 0 ? 'Спершу створіть проєкт' : undefined}
              onClick={() => setChoosing(true)}
            >
              Додати епізод
            </button>
          )}
        </div>
      </header>

      {state?.flash && (
        <p className={`${ui.banner} ${ui.bannerSuccess} ${styles.flash}`} role="status">
          {state.flash}
        </p>
      )}

      <section className={styles.section} aria-labelledby="my-comics">
        <h2 id="my-comics" className={styles.sectionTitle}>
          Мої комікси
        </h2>
        {comics.status === 'loading' && <p className={styles.empty} aria-busy="true">Завантаження…</p>}
        {comics.status === 'error' && <ErrorMessage error={comics.error} onRetry={comics.retry} />}
        {comics.status === 'success' &&
          (list.length === 0 ? (
            <p className={styles.empty}>Проєктів ще немає. Створіть перший, щоб додати до нього епізоди.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className="visually-hidden">Ваші проєкти та епізоди</caption>
                <thead>
                  <tr>
                    <th scope="col">Проєкт / Епізод</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Дії</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((comic) => {
                    const open = !collapsed.has(comic.id)
                    return (
                      <Fragment key={comic.id}>
                        <ComicRow comic={comic} open={open} onToggle={() => toggle(comic.id)} onDelete={() => setTarget({ kind: 'comic', comic })} />
                        {open &&
                          comic.episodes.map((episode) => (
                            <EpisodeRow key={episode.id} episode={episode} onDelete={() => setTarget({ kind: 'episode', comic, episode })} />
                          ))}
                        {open && comic.episodes.length === 0 && (
                          <tr className={styles.episodeRow}>
                            <td colSpan={3}>Епізодів ще немає.</td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}
      </section>

      {target && (
        <ConfirmModal
          title={target.kind === 'comic' ? `Видалити проєкт «${target.comic.title}»?` : `Видалити ${episodeTitle(target.episode)}?`}
          confirmLabel={(target.kind === 'comic' ? target.comic.willHide : target.episode.willHide) ? 'Приховати' : 'Видалити'}
          danger
          onConfirm={confirmDelete}
          onClose={() => setTarget(null)}
        >
          {target.kind === 'comic'
            ? target.comic.willHide
              ? 'Проєкт буде приховано з каталогу. Читачі, які вже придбали його епізоди, збережуть доступ.'
              : 'Проєкт і всі його епізоди буде видалено назавжди. Це не можна скасувати.'
            : episodeAfterDelete(target.episode)}
        </ConfirmModal>
      )}
      {choosing && <ProjectChooser comics={list} onClose={() => setChoosing(false)} />}
    </main>
  )
}
