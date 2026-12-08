// File uploads with a progress bar. fetch() cannot report how much of a request body has been sent, so uploads go
// through XMLHttpRequest. Sign-in, token refresh and error handling are the same as for the other requests.
import { ApiError, refreshSession, toApiError, withTokenRefresh } from './http.ts'
import { accessTokenSecondsLeft } from './tokenStore.ts'

/** A file over this size is not worth sending twice, so the token is renewed before it is sent. */
export const LARGE_UPLOAD_BYTES = 12 * 1024 * 1024
/** With less than this left, the token is renewed before any upload. */
export const MIN_TOKEN_SECONDS = 120
// An upload can end without an answer although the connection is fine (see uploadForm), so the message names both.
export const UPLOAD_FAILED_MESSAGE = 'Не вдалося надіслати файл. Перевірте з’єднання або спробуйте за хвилину'

export const needsFreshToken = (bytes: number, secondsLeft: number | null): boolean =>
  bytes > LARGE_UPLOAD_BYTES || (secondsLeft !== null && secondsLeft < MIN_TOKEN_SECONDS)

const fileBytes = (form: FormData): number =>
  [...form.values()].reduce<number>((total, value) => total + (typeof value === 'string' ? 0 : value.size), 0)

export interface UploadOptions {
  method: 'POST' | 'PUT' | 'PATCH'
  body: FormData
  /** 0..1 of the request body. */
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

/** Thrown when the upload was cancelled by the user. Not an error to show. */
export class UploadCancelled extends Error {
  constructor() {
    super('Завантаження скасовано')
    this.name = 'UploadCancelled'
  }
}

function sendOnce<T>(path: string, { method, body, onProgress, signal }: UploadOptions, token: string | null): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelled())
      return
    }
    const xhr = new XMLHttpRequest()
    xhr.open(method, path)
    xhr.withCredentials = true
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    xhr.responseType = 'text'

    const onAbort = () => xhr.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => signal?.removeEventListener('abort', onAbort)

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total)
    }
    xhr.onload = () => {
      done()
      let payload: unknown = null
      try {
        payload = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : null
      } catch {
        // A proxy can answer with HTML.
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1)
        resolve(payload as T)
      } else {
        reject(toApiError(xhr.status, payload))
      }
    }
    xhr.onerror = () => {
      done()
      reject(new ApiError(0, 'NETWORK_ERROR', UPLOAD_FAILED_MESSAGE))
    }
    xhr.onabort = () => {
      done()
      reject(new UploadCancelled())
    }
    xhr.send(body)
  })
}

// Set when an upload ended without an answer: that is also how a refusal of the token can look (see below).
let doubtToken = false

/**
 * An upload that is refused for its token costs the whole file. So the token is renewed first when needed; a failure
 * to renew it is the failure of the upload. A 401 that comes all the same is handled as for every request.
 *
 * It may not come, though: the server does not read more than 1 MiB of a request with a bad token, and a browser that
 * is still sending then sees only a broken connection. So after any upload without an answer, the next one renews the
 * token first, and «Повторити» cannot go on failing with the same token.
 */
export async function uploadForm<T>(path: string, options: UploadOptions): Promise<T> {
  if (doubtToken || needsFreshToken(fileBytes(options.body), accessTokenSecondsLeft())) {
    await refreshSession()
    doubtToken = false
  }
  try {
    return await withTokenRefresh((token) => sendOnce<T>(path, options, token))
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NETWORK_ERROR') doubtToken = true
    throw error
  }
}
