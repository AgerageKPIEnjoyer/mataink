import { Link, useParams, useSearchParams } from 'react-router'
import { AuthorBlock } from '../components/AuthorBlock.tsx'
import { Breadcrumbs } from '../components/Breadcrumbs.tsx'
import { ComicInfo } from '../components/ComicInfo.tsx'
import { EpisodeList } from '../components/EpisodeList.tsx'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { useComic, useEpisodeList } from '../features/catalog/hooks.ts'
import { withPage } from '../features/catalog/paths.ts'
import { parseSearchParams } from '../features/catalog/searchParams.ts'
import styles from './Page.module.css'

/** A comic: description, author, rating, and the episodes (screen 4.5). */
export function ComicPage() {
  const { comicId = '' } = useParams()
  const [params] = useSearchParams()
  const { page } = parseSearchParams(params)
  const comic = useComic(comicId)
  const episodes = useEpisodeList(comicId, page)

  if (comic.status === 'error' && comic.error.status === 404) {
    return (
      <main className={styles.page}>
        <h1 className={styles.title}>Комікс не знайдено</h1>
        <p>Можливо, він ще не опублікований або посилання хибне.</p>
        <p>
          <Link to="/">Повернутися до каталогу</Link>
        </p>
      </main>
    )
  }

  return (
    <main className={styles.page}>
      {comic.status === 'loading' && <p aria-busy="true">Завантаження…</p>}
      {comic.status === 'error' && <ErrorMessage error={comic.error} onRetry={comic.retry} />}
      {comic.status === 'success' && (
        <>
          <Breadcrumbs items={[{ label: 'Каталог', to: '/' }, { label: comic.data.title }]} />
          <ComicInfo comic={comic.data} />
          <AuthorBlock author={comic.data.author} />
          <EpisodeList comicId={comic.data.id} resource={episodes} hrefFor={(next) => withPage(params, next)} />
        </>
      )}
    </main>
  )
}
