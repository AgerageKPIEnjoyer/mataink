import type { RefObject } from 'react'
import { Link, useLocation } from 'react-router'
import type { EpisodeMeta } from '@mataink/shared'
import { comicPath, episodePath } from '../../features/catalog/paths.ts'
import { useAuth } from '../../features/auth/useAuth.ts'
import { ArrowLeftIcon, ArrowRightIcon } from '../icons.tsx'
import styles from './ReaderBar.module.css'

interface ReaderBarProps {
  comicId: string
  /** Not known until the episode has loaded. */
  episode: Pick<EpisodeMeta, 'comicTitle' | 'number' | 'prevNumber' | 'nextNumber'> | null
  /** The element that grows with the scroll position. */
  progress: RefObject<HTMLDivElement | null>
}

function Neighbour({ comicId, number, direction }: { comicId: string; number: number | null; direction: 'prev' | 'next' }) {
  const label = direction === 'prev' ? 'Попередній епізод' : 'Наступний епізод'
  const icon = direction === 'prev' ? <ArrowLeftIcon /> : <ArrowRightIcon />
  return number === null ? (
    <button type="button" className={styles.step} disabled aria-label={label}>
      {icon}
    </button>
  ) : (
    <Link to={episodePath(comicId, number)} className={styles.step} aria-label={`${label}: ${number}`}>
      {icon}
    </Link>
  )
}

/** Top bar of the reading mode (screen 4.6): back to the comic, title, episode navigation and position. */
export function ReaderBar({ comicId, episode, progress }: ReaderBarProps) {
  const auth = useAuth()
  const { pathname } = useLocation()

  return (
    <header className={styles.bar}>
      <div className={styles.row}>
        <Link to={comicPath(comicId)} className={styles.back}>
          <ArrowLeftIcon />
          <span>До коміксу</span>
        </Link>
        <Link to="/" className={styles.logo}>
          MataInk
        </Link>
        {episode && <span className={styles.title}>{episode.comicTitle}</span>}

        {episode && (
          <nav className={styles.steps} aria-label="Епізоди">
            <Neighbour comicId={comicId} number={episode.prevNumber} direction="prev" />
            <span className={styles.current}>Епізод {episode.number}</span>
            <Neighbour comicId={comicId} number={episode.nextNumber} direction="next" />
          </nav>
        )}

        <div className={styles.user}>
          {auth.status === 'authenticated' && (
            <span className={styles.account} title={auth.user.nickname}>
              <span className={styles.avatar} aria-hidden="true">
                {[...auth.user.nickname][0]?.toUpperCase()}
              </span>
              <span className={styles.nickname}>{auth.user.nickname}</span>
            </span>
          )}
          {auth.status === 'guest' && (
            <Link to="/login" state={{ from: pathname }} className={styles.login}>
              Увійти
            </Link>
          )}
        </div>
      </div>
      <div className={styles.track} aria-hidden={episode === null}>
        <div
          ref={progress}
          className={styles.fill}
          role="progressbar"
          aria-label="Позиція в епізоді"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
        />
      </div>
    </header>
  )
}
