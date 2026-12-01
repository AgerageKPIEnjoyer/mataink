import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, GENERIC_ERROR_MESSAGE } from '../../api/http.ts'
import type { FieldErrors } from './validation.ts'

interface AuthFormOptions<Values> {
  initialValues: Values
  validate: (values: Values) => FieldErrors<Values>
  submit: (values: Values) => Promise<void>
}

/** State of an auth form: values, errors under the fields, the error of the whole form and the submit progress. */
export function useAuthForm<Values extends Record<keyof Values, string>>(options: AuthFormOptions<Values>) {
  const [values, setValues] = useState(options.initialValues)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submitted = useRef(false)
  // State updates are not immediate, so a ref blocks a double submit.
  const inFlight = useRef(false)

  function setField(field: keyof Values, value: string) {
    const next = { ...values, [field]: value }
    setValues(next)
    // After the first attempt the messages follow what the user types.
    if (submitted.current) {
      setErrors(options.validate(next))
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current) return

    submitted.current = true
    setFormError(null)
    const clientErrors = options.validate(values)
    setErrors(clientErrors)
    if (Object.keys(clientErrors).length > 0) return

    inFlight.current = true
    setSubmitting(true)
    try {
      await options.submit(values)
    } catch (error) {
      if (error instanceof ApiError && error.fields && Object.keys(error.fields).length > 0) {
        setErrors(error.fields as FieldErrors<Values>)
      } else {
        setFormError(error instanceof ApiError ? error.message : GENERIC_ERROR_MESSAGE)
      }
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return { values, errors, formError, submitting, setField, handleSubmit }
}
