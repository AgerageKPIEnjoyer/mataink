import { useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { ErrorMessage } from '../components/ErrorMessage.tsx'
import { EpisodeLike } from '../components/reader/EpisodeLike.tsx'
import { LockedEpisodeView } from '../components/reader/LockedEpisodeView.tsx'
import { PageImage } from '../components/reader/PageImage.tsx'
import { ReaderBar } from '../components/reader/ReaderBar.tsx'
import { comicPath, episodePath } from '../features/catalog/paths.ts'
import { useSessionKey } from '../features/auth/useSessionKey.ts'
import { useEpisode, useScrollProgress, useViewCounter } from '../features/reader/hooks.ts'
import { chapterLabel, pageLoading, readerContent } from '../features/reader/readerState.ts'
import styles from './ReaderPage.module.css'

/** Reading mode: pages one under another, or the lock panel (screen 4.6). It has its own bar instead of the header. */
export function ReaderPage() {
  const { comicId = '', number = '' } = useParams()
  const { pathname } = useLocation()
  const { resource, episode, reportImageError, refreshLinks, reload } = useEpisode(comicId, number)
  const session = useSessionKey()
  const progress = useScrollProgress<HTMLDivElement>()
  useViewCounter(comicId, number, episode)

  // A new episode starts at the top.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [comicId, number])

  const content = episode ? readerContent(episode) : null

  return (
    <div className={styles.reader}>
      <ReaderBar comicId={comicId} episode={episode} progress={progress} />
      <main className={styles.main}>
        {resource.status === 'loading' && (
          <p className={styles.status} aria-busy="true">
            Завантаження…
          </p>
        )}

        {resource.status === 'error' &&
          (resource.error.status === 404 ? (
            <div className={styles.status}>
              <h1>Епізод не знайдено</h1>
              <p>
                <Link to={comicPath(comicId)}>Повернутися до коміксу</Link>
              </p>
            </div>
          ) : (
            <div className={styles.error}>
              <ErrorMessage error={resource.error} onRetry={resource.retry} />
            </div>
          ))}

        {episode && content && (
          <>
            <header className={styles.heading}>
              <p className={styles.chapter}>{chapterLabel(episode.number)}</p>
              <h1 className={styles.title}>{episode.title}</h1>
            </header>

            {content.kind === 'locked' ? (
              <LockedEpisodeView
                key={`${comicId}/${number}/${session.key}`}
                episode={content.episode}
                panel={content.panel}
                returnTo={pathname}
                onPurchased={reload}
              />
            ) : (
              <div className={styles.pages}>
                {content.pages.map((page, index) => (
                  <PageImage
                    key={page.pageNumber}
                    url={page.url}
                    alt={`${episode.comicTitle}, епізод ${episode.number}, сторінка ${page.pageNumber}`}
                    loading={pageLoading(index)}
                    highPriority={index === 0}
                    onError={reportImageError}
                    onRetry={() => void refreshLinks()}
                  />
                ))}
              </div>
            )}

            {content.kind !== 'locked' && (
              <EpisodeLike
                key={`${comicId}/${number}/${episode.liked}/${episode.likesCount}/${episode.likeAccess}`}
                comicId={episode.comicId}
                number={episode.number}
                likesCount={episode.likesCount}
                liked={episode.liked}
                access={episode.likeAccess}
              />
            )}

            <nav className={styles.footerNav} aria-label="Епізоди">
              {episode.prevNumber !== null ? (
                <Link to={episodePath(comicId, episode.prevNumber)} className={styles.footerLink}>
                  ← Попередній епізод
                </Link>
              ) : (
                <span />
              )}
              {episode.nextNumber !== null ? (
                <Link to={episodePath(comicId, episode.nextNumber)} className={styles.footerLink}>
                  Наступний епізод →
                </Link>
              ) : (
                <Link to={comicPath(comicId)} className={styles.footerLink}>
                  До сторінки коміксу
                </Link>
              )}
            </nav>
          </>
        )}
      </main>
    </div>
  )
}
