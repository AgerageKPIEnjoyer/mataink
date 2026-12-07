// File uploads with a progress bar. fetch() cannot report how much of a request body has been sent, so uploads go
// through XMLHttpRequest. Sign-in, token refresh and error handling are the same as for the other requests.
import { ApiError, NETWORK_ERROR_MESSAGE, toApiError, withTokenRefresh } from './http.ts'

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
      reject(new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE))
    }
    xhr.onabort = () => {
      done()
      reject(new UploadCancelled())
    }
    xhr.send(body)
  })
}

export function uploadForm<T>(path: string, options: UploadOptions): Promise<T> {
  return withTokenRefresh((token) => sendOnce<T>(path, options, token))
}
