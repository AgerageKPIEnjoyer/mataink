import { useRef } from 'react'
import { Link, useNavigate } from 'react-router'
import { IMAGE_EXTENSIONS } from '@mataink/shared'
import type { UserDto } from '@mataink/shared'
import ui from '../components/author/AuthorUi.module.css'
import { Avatar } from '../components/Avatar.tsx'
import { ArrowLeftIcon } from '../components/icons.tsx'
import { PasswordField } from '../components/PasswordField.tsx'
import { TextField } from '../components/TextField.tsx'
import { useAuth } from '../features/auth/useAuth.ts'
import { PROFILE_HOME } from '../features/profile/paths.ts'
import { useProfileSettings } from '../features/profile/useProfileSettings.ts'
import styles from './ProfileSettingsPage.module.css'

const hint = (text: string) => <p className={styles.hint}>{text}</p>

function SettingsForm({ user }: { user: UserDto }) {
  const form = useProfileSettings(user)
  const navigate = useNavigate()
  const fileInput = useRef<HTMLInputElement>(null)
  const { values, errors, avatar } = form
  const shownUrl = avatar.kind === 'remove' ? null : (form.preview ?? user.avatarUrl)

  return (
    <form
      noValidate
      className={styles.card}
      onSubmit={(event) => {
        event.preventDefault()
        void form.save()
      }}
    >
      <section aria-labelledby="settings-profile" className={styles.section}>
        <h2 id="settings-profile" className={styles.sectionTitle}>
          Профіль
        </h2>
        <div className={styles.avatarRow}>
          <Avatar url={shownUrl} nickname={user.nickname} className={styles.avatar} />
          <div className={styles.avatarActions}>
            <input
              ref={fileInput}
              type="file"
              hidden
              accept={IMAGE_EXTENSIONS.join(',')}
              onChange={(event) => {
                const chosen = event.target.files?.[0]
                if (chosen) form.chooseAvatar(chosen)
                event.target.value = ''
              }}
            />
            <div className={styles.avatarButtons}>
              <button type="button" className={ui.button} disabled={form.saving} onClick={() => fileInput.current?.click()}>
                Змінити аватар
              </button>
              {avatar.kind !== 'keep' ? (
                <button type="button" className={ui.buttonLink} onClick={() => form.setAvatarChange('keep')}>
                  Скасувати вибір
                </button>
              ) : (
                user.avatarUrl && (
                  <button type="button" className={ui.buttonLink} onClick={() => form.setAvatarChange('remove')}>
                    Видалити аватар
                  </button>
                )
              )}
            </div>
            {hint(
              avatar.kind === 'keep' ? 'JPG, PNG або WebP, до 2 МБ' : 'Зміна аватара застосується після збереження',
            )}
            {errors.avatar && (
              <p className={ui.error} role="alert">
                {errors.avatar}
              </p>
            )}
          </div>
        </div>

        <div className={styles.fields}>
          <TextField
            label="Нікнейм"
            name="nickname"
            autoComplete="nickname"
            value={values.nickname}
            error={errors.nickname}
            hint={hint('3–30 символів, має бути унікальним')}
            onChange={(value) => form.setField('nickname', value)}
          />
          <TextField
            label="E-mail"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            error={errors.email}
            hint={hint('Зміна e-mail потребує поточного пароля')}
            onChange={(value) => form.setField('email', value)}
          />
        </div>
      </section>

      <section aria-labelledby="settings-password" className={styles.section}>
        <h2 id="settings-password" className={styles.sectionTitle}>
          Зміна пароля
        </h2>
        <div className={styles.fields}>
          <PasswordField
            plain
            label="Поточний пароль"
            name="currentPassword"
            autoComplete="current-password"
            value={values.currentPassword}
            error={errors.currentPassword}
            onChange={(value) => form.setField('currentPassword', value)}
          />
          <PasswordField
            plain
            label="Новий пароль"
            name="newPassword"
            autoComplete="new-password"
            placeholder="Введіть новий пароль"
            value={values.newPassword}
            error={errors.newPassword}
            onChange={(value) => form.setField('newPassword', value)}
          />
          <PasswordField
            plain
            label="Підтвердіть новий пароль"
            name="newPasswordConfirm"
            autoComplete="new-password"
            placeholder="Підтвердіть новий пароль"
            value={values.newPasswordConfirm}
            error={errors.newPasswordConfirm}
            hint={hint('Щонайменше 8 символів, одна літера та одна цифра')}
            onChange={(value) => form.setField('newPasswordConfirm', value)}
          />
        </div>
      </section>

      {form.formError && (
        <p className={`${ui.banner} ${ui.bannerDanger}`} role="alert">
          {form.formError}
        </p>
      )}
      {form.notice && (
        <p className={`${ui.banner} ${ui.bannerSuccess}`} role="status">
          {form.notice}
        </p>
      )}

      <div className={styles.actions}>
        <button type="submit" className={ui.buttonPrimary} disabled={form.saving}>
          {form.saving ? 'Збереження…' : 'Зберегти зміни'}
        </button>
        <button type="button" className={ui.button} disabled={form.saving} onClick={() => navigate(PROFILE_HOME)}>
          Скасувати
        </button>
      </div>
    </form>
  )
}

/** Avatar, nickname, e-mail and password (screen 4.14, ТЗ 4.1.1-13). */
export function ProfileSettingsPage() {
  const auth = useAuth()
  if (auth.status !== 'authenticated') return null

  return (
    <main className={styles.page}>
      <Link to={PROFILE_HOME} className={ui.back}>
        <ArrowLeftIcon />
        Назад до профілю
      </Link>
      <h1 className={styles.title}>Налаштування профілю</h1>
      <SettingsForm key={auth.user.id} user={auth.user} />
    </main>
  )
}
