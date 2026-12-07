import { Link } from 'react-router'
import type { AuthorComicItem } from '@mataink/shared'
import { newEpisodePath } from '../../features/author/paths.ts'
import { Modal } from '../Modal.tsx'
import styles from '../../pages/AuthorCabinetPage.module.css'

/** «Додати епізод» without a project at hand: the author picks the project first. */
export function ProjectChooser({ comics, onClose }: { comics: AuthorComicItem[]; onClose: () => void }) {
  return (
    <Modal title="До якого проєкту додати епізод?" onClose={onClose}>
      <ul className={styles.chooserList}>
        {comics.map((comic) => (
          <li key={comic.id}>
            <Link className={styles.chooserLink} to={newEpisodePath(comic.id)}>
              {comic.title}
            </Link>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
