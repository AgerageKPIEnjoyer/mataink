import { useState } from 'react'
import { CONTENT_MESSAGES } from '@mataink/shared'
import { createComic, updateComic } from '../../api/authorApi.ts'
import { ApiError } from '../../api/http.ts'
import { messageOf } from './hooks.ts'
import { hasProjectErrors, toggleGenre, validateCover, validateProject } from './projectForm.ts'
import type { ProjectErrors, ProjectValues } from './projectForm.ts'

/** The server's messages per field, for the fields that this form has. */
function fromServer(error: unknown): ProjectErrors {
  const result: ProjectErrors = {}
  if (error instanceof ApiError && error.fields) {
    const { title, synopsis, genreIds, credits, cover } = error.fields
    if (title) result.title = title
    if (synopsis) result.synopsis = synopsis
    if (genreIds) result.genreIds = genreIds
    if (credits) result.credits = credits
    if (cover) result.cover = cover
  }
  return result
}

/** State and actions of the project form (screen 4.16). `comicId` is null while the project is being created. */
export function useProjectForm(comicId: number | null, initial: ProjectValues) {
  const [values, setValues] = useState(initial)
  const [cover, setCover] = useState<File | null>(null)
  const [errors, setErrors] = useState<ProjectErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState(0)
  const [saved, setSaved] = useState(false)

  const edit = (change: Partial<ProjectValues>) => {
    setValues((current) => ({ ...current, ...change }))
    setSaved(false)
  }

  return {
    values,
    cover,
    errors,
    formError,
    saving,
    progress,
    saved,
    setTitle: (title: string) => edit({ title }),
    setSynopsis: (synopsis: string) => edit({ synopsis }),
    setCredits: (credits: ProjectValues['credits']) => edit({ credits }),
    toggleGenre: (genreId: number) => edit({ genreIds: toggleGenre(values.genreIds, genreId) }),
    chooseCover(file: File) {
      const problem = validateCover(file)
      setErrors((current) => ({ ...current, cover: problem ?? undefined }))
      if (!problem) {
        setCover(file)
        setSaved(false)
      }
    },
    /** A drop that is not one picture (a text, a link, several files): shown like any other problem with the cover. */
    reportCoverProblem(message: string) {
      setErrors((current) => ({ ...current, cover: message }))
    },
    /** Validates and sends. Returns the id of the project, or null when something must be fixed first. */
    async save(): Promise<number | null> {
      const { errors: found, fields } = validateProject(values)
      if (comicId === null && !cover) found.cover = CONTENT_MESSAGES.coverRequired
      setErrors(found)
      setFormError(null)
      if (hasProjectErrors(found) || !fields) return null

      setSaving(true)
      setProgress(0)
      try {
        const options = { onProgress: setProgress }
        if (comicId === null) {
          return (await createComic(fields, cover as File, options)).id
        }
        await updateComic(comicId, fields, cover, options)
        setCover(null)
        setSaved(true)
        return comicId
      } catch (error) {
        const fromApi = fromServer(error)
        setErrors(fromApi)
        setFormError(hasProjectErrors(fromApi) ? 'Перевірте виділені поля' : messageOf(error))
        return null
      } finally {
        setSaving(false)
      }
    },
  }
}
