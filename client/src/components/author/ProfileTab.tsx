import { BIO_MAX_LENGTH, characterCount, normalizeText } from '@mataink/shared'
import type { OwnProfileDto } from '@mataink/shared'
import { useOwnProfile, useProfileForm } from '../../features/author/cabinetHooks.ts'
import cabinet from '../../pages/AuthorCabinetPage.module.css'
import { ErrorMessage } from '../ErrorMessage.tsx'
import ui from './AuthorUi.module.css'
import styles from './CabinetTabs.module.css'

function ProfileForm({ profile }: { profile: OwnProfileDto }) {
  const form = useProfileForm(profile)
  const { errors } = form
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void form.save()
      }}
    >
      <div className={ui.field}>
        <label className={ui.label} htmlFor="bio">
          Про автора
        </label>
        <textarea
          id="bio"
          className={`${ui.textarea} ${errors.bio ? ui.invalid : ''}`}
          value={form.values.bio}
          aria-invalid={Boolean(errors.bio)}
          aria-describedby={errors.bio ? 'bio-error' : undefined}
          onChange={(event) => form.setBio(event.target.value)}
        />
        <span className={ui.counter}>
          {characterCount(normalizeText(form.values.bio).trim())}/{BIO_MAX_LENGTH}
        </span>
        {errors.bio && (
          <p id="bio-error" className={ui.error} role="alert">
            {errors.bio}
          </p>
        )}
      </div>

      {form.values.links.map((link, index) => {
        const id = `social-link-${index}`
        const problem = errors.rows?.[index]
        return (
          <div key={index} className={ui.field}>
            <label className={ui.label} htmlFor={id}>
              Соціальна мережа {index + 1}
            </label>
            <input
              id={id}
              type="url"
              className={`${ui.input} ${problem ? ui.invalid : ''}`}
              placeholder="https://"
              value={link}
              aria-invalid={Boolean(problem)}
              aria-describedby={problem ? `${id}-error` : undefined}
              onChange={(event) => form.setLink(index, event.target.value)}
            />
            {problem && (
              <p id={`${id}-error`} className={ui.error} role="alert">
                {problem}
              </p>
            )}
          </div>
        )
      })}
      {errors.socialLinks && (
        <p className={ui.error} role="alert">
          {errors.socialLinks}
        </p>
      )}
      {form.canAddLink && (
        <p className={styles.addLink}>
          <button type="button" className={ui.buttonLink} onClick={form.addLink}>
            Додати посилання
          </button>
        </p>
      )}

      {form.failure && (
        <p className={`${ui.banner} ${ui.bannerDanger}`} role="alert">
          {form.failure}
        </p>
      )}
      {form.saved && (
        <p className={`${ui.banner} ${ui.bannerSuccess}`} role="status">
          Профіль збережено. Читачі бачать його в блоці «Про автора».
        </p>
      )}
      <button type="submit" className={ui.buttonPrimary} disabled={form.saving}>
        {form.saving ? 'Збереження…' : 'Зберегти'}
      </button>
    </form>
  )
}

/** «Публічний профіль» (ТЗ 4.1.2-12). */
export function ProfileTab() {
  const profile = useOwnProfile()
  return (
    <section className={cabinet.section} aria-labelledby="public-profile">
      <h2 id="public-profile" className={cabinet.sectionTitle}>
        Публічний профіль
      </h2>
      {profile.status === 'loading' && (
        <p className={cabinet.empty} aria-busy="true">
          Завантаження…
        </p>
      )}
      {profile.status === 'error' && <ErrorMessage error={profile.error} onRetry={profile.retry} />}
      {profile.status === 'success' && <ProfileForm profile={profile.data} />}
    </section>
  )
}
