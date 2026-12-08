import { useEffect, useRef, useState } from 'react'
import type { UserDto } from '@mataink/shared'
import { changePassword } from '../../api/authApi.ts'
import { ApiError } from '../../api/http.ts'
import { removeAvatar, updateProfile, uploadAvatar } from '../../api/profileApi.ts'
import { useAuth } from '../auth/useAuth.ts'
import { messageOf } from '../messageOf.ts'
import { checkAvatarFile, initialValues, planSave, runSave, savedMessage, validateSettings } from './settingsForm.ts'
import type { AvatarChange, SaveStep, SettingsErrors, SettingsValues } from './settingsForm.ts'

/** A temporary address of the chosen file, for the preview. */
function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) return
    const created = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only after the effect has made it
    setUrl(created)
    return () => {
      URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [file])
  return file ? url : null
}

/** The messages of the server, under the fields of this form. */
function fieldErrors(step: SaveStep, error: unknown): SettingsErrors {
  const fields = error instanceof ApiError ? error.fields : undefined
  // A refused picture has no field of its own in the answer.
  if (step.kind === 'upload' || step.kind === 'remove') return { avatar: messageOf(error) }
  const { nickname, email, currentPassword, newPassword, newPasswordConfirm } = fields ?? {}
  const found = { nickname, email, currentPassword, newPassword, newPasswordConfirm }
  return Object.fromEntries(Object.entries(found).filter(([, message]) => message !== undefined))
}

/** State and actions of the settings form (screen 4.14). */
export function useProfileSettings(user: UserDto) {
  const { updateUser } = useAuth()
  const [values, setValues] = useState(() => initialValues(user))
  const [avatar, setAvatar] = useState<AvatarChange>({ kind: 'keep' })
  const [errors, setErrors] = useState<SettingsErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const preview = useObjectUrl(avatar.kind === 'upload' ? avatar.file : null)

  function clearMessages() {
    setFormError(null)
    setNotice(null)
  }

  async function save() {
    if (inFlight.current) return
    clearMessages()
    const found = validateSettings(values, user)
    // A refused file stays reported until another one is chosen.
    setErrors((current) => ({ ...found, avatar: current.avatar }))
    if (Object.keys(found).length > 0) return
    const steps = planSave(values, user, avatar)
    if (steps.length === 0) {
      setNotice('Немає змін для збереження.')
      return
    }

    inFlight.current = true
    setSaving(true)
    let latest = user
    const outcome = await runSave(steps, { updateProfile, changePassword, uploadAvatar, removeAvatar }, (next) => {
      latest = next
      updateUser(next)
    })

    // Fields of what was saved show the stored values again.
    const done = new Set(outcome.saved.map((step) => step.kind))
    setValues((current) => ({
      ...current,
      ...(done.has('profile') ? { nickname: latest.nickname, email: latest.email } : {}),
      ...(done.has('password') ? { newPassword: '', newPasswordConfirm: '' } : {}),
      ...(outcome.failed ? {} : { currentPassword: '' }),
    }))
    if (done.has('upload') || done.has('remove')) setAvatar({ kind: 'keep' })
    setNotice(savedMessage(outcome))
    if (outcome.failed) {
      const fromServer = fieldErrors(outcome.failed.step, outcome.failed.error)
      setErrors(fromServer)
      setFormError(Object.keys(fromServer).length > 0 ? null : messageOf(outcome.failed.error))
    }
    inFlight.current = false
    setSaving(false)
  }

  return {
    values,
    errors,
    formError,
    notice,
    saving,
    avatar,
    preview,
    save,
    setField(field: keyof SettingsValues, value: string) {
      setValues((current) => ({ ...current, [field]: value }))
      setErrors((current) => ({ ...current, [field]: undefined }))
      clearMessages()
    },
    chooseAvatar(file: File) {
      clearMessages()
      const problem = checkAvatarFile(file)
      setErrors((current) => ({ ...current, avatar: problem ?? undefined }))
      if (!problem) setAvatar({ kind: 'upload', file })
    },
    /** «Видалити аватар» and taking a choice back. */
    setAvatarChange(change: 'keep' | 'remove') {
      clearMessages()
      setErrors((current) => ({ ...current, avatar: undefined }))
      setAvatar({ kind: change })
    },
  }
}
