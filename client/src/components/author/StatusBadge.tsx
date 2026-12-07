import { COMIC_STATUS_LABELS, EPISODE_STATUS_LABELS } from '@mataink/shared'
import type { EpisodeStatus } from '@mataink/shared'
import styles from './AuthorUi.module.css'

type Status = EpisodeStatus | keyof typeof COMIC_STATUS_LABELS

const label = (status: Status): string =>
  status === 'draft' || status === 'published'
    ? COMIC_STATUS_LABELS[status]
    : EPISODE_STATUS_LABELS[status]

/** The colour is a hint, the text is the information. An episode «draft» and a comic «draft» read the same. */
export function StatusBadge({ status }: { status: Status }) {
  return <span className={`${styles.badge} ${styles[`badge_${status}`]}`}>{label(status)}</span>
}
