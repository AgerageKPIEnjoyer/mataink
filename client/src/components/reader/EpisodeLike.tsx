import { Link, useLocation } from 'react-router'
import type { LikeAccess } from '@mataink/shared'
import { useSessionKey } from '../../features/auth/useSessionKey.ts'
import { useLike } from '../../features/like/hooks.ts'
import { likeControlKind, likesCountText } from '../../features/like/like.ts'
import { HeartIcon } from '../icons.tsx'
import styles from './EpisodeLike.module.css'

interface EpisodeLikeProps {
  comicId: number
  number: number
  likesCount: number
  liked: boolean
  access: LikeAccess
}

/**
 * The like of an episode at the end of the reader page (ТЗ 4.1.5-08): a toggle button with the count. A guest is sent
 * to the login and comes back to this page; the author and a moderator only see the count.
 */
export function EpisodeLike({ comicId, number, likesCount, liked, access }: EpisodeLikeProps) {
  const { role } = useSessionKey()
  const { pathname, search } = useLocation()
  const { like, pending, error, toggle } = useLike(comicId, number, { liked, likesCount })
  const kind = likeControlKind(access, role)
  const count = (
    <span className={styles.count} aria-live="polite">
      {likesCountText(like.likesCount)}
    </span>
  )

  return (
    <section className={styles.like} aria-label="Вподобання епізоду">
      {kind === 'toggle' && (
        <button
          type="button"
          className={like.liked ? `${styles.button} ${styles.pressed}` : styles.button}
          aria-pressed={like.liked}
          disabled={pending}
          onClick={toggle}
        >
          <HeartIcon filled={like.liked} size={20} />
          Подобається
        </button>
      )}
      {kind === 'login' && (
        <Link to="/login" state={{ from: `${pathname}${search}` }} className={styles.button}>
          <HeartIcon size={20} />
          Увійдіть, щоб вподобати
        </Link>
      )}
      {kind === 'none' || kind === 'own_episode' ? (
        <span className={styles.display}>
          <HeartIcon size={20} filled={false} />
          {count}
        </span>
      ) : (
        count
      )}
      {kind === 'own_episode' && <p className={styles.note}>Автор не може вподобати власний епізод.</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
