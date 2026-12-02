import type { AuthorProfileDto } from '@mataink/shared'
import { LinkIcon } from './icons.tsx'
import styles from './AuthorBlock.module.css'

/** The host of a link, for its label: https://www.example.com/a → example.com. */
const linkLabel = (url: string): string => new URL(url).hostname.replace(/^www\./, '')

/** «Про автора»: the public profile of the owner of the comic. */
export function AuthorBlock({ author }: { author: AuthorProfileDto }) {
  return (
    <section className={styles.card} aria-labelledby="about-author">
      <h2 id="about-author" className={styles.heading}>
        Про автора
      </h2>
      <div className={styles.body}>
        {author.avatarUrl ? (
          <img src={author.avatarUrl} alt="" className={styles.avatar} />
        ) : (
          <span className={styles.avatar} aria-hidden="true">
            {[...author.nickname][0]?.toUpperCase()}
          </span>
        )}
        <div className={styles.text}>
          <p className={styles.nickname}>{author.nickname}</p>
          {author.bio && <p className={styles.bio}>{author.bio}</p>}
          {author.socialLinks.length > 0 && (
            <ul className={styles.links}>
              {author.socialLinks.map((url) => (
                <li key={url}>
                  {/* Links come from the profile text of the author, so they never get the referrer or an opener. */}
                  <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={styles.link}>
                    <LinkIcon />
                    {linkLabel(url)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
