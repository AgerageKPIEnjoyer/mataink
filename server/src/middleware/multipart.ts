// Reads a multipart/form-data request with ONE file and a few small text fields (ТЗ 4.5.1-03). Limits are enforced
// while the bytes arrive, not afterwards: too large a file, a second file or an unknown field stops the request at
// once, and the rest of the request is thrown away. The name of the uploaded file is never read or used.
import { createWriteStream } from 'node:fs'
import type { WriteStream } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Request } from 'express'
import busboy from 'busboy'
import { MEDIA_MESSAGES } from '@mataink/shared'
import { AppError, payloadTooLargeError, unsupportedFileError, validationError } from '../errors.js'

/** The text fields (a JSON document of a project, a few numbers) are small. */
const FIELD_MAX_BYTES = 64 * 1024
/** What a request may weigh on top of its file: field values and the multipart framing. */
const FRAMING_ALLOWANCE_BYTES = 256 * 1024

export type UploadedFile = { kind: 'memory'; bytes: Buffer } | { kind: 'disk'; path: string; size: number }

export interface MultipartSpec {
  /** The only text fields that are accepted. */
  fields: readonly string[]
  file: {
    /** The only accepted name of the file part. */
    name: string
    maxBytes: number
    /** Pictures are kept in memory; archives go to a temporary file. */
    storage: 'memory' | 'disk'
    required: boolean
    tooLargeMessage: string
  }
  /** Where temporary files go. Every file is removed by dispose(), also when the request fails. */
  tmpDir: string
}

export interface ParsedForm {
  fields: Record<string, string>
  file: UploadedFile | null
  /** Removes the temporary file. Safe to call more than once. Always call it, in a finally block. */
  dispose(): Promise<void>
}

const notMultipart = () => unsupportedFileError('Очікується форма з файлом (multipart/form-data)')

export function readMultipart(req: Request, spec: MultipartSpec): Promise<ParsedForm> {
  if (!req.is('multipart/form-data')) {
    return Promise.reject(notMultipart())
  }
  const declaredLength = Number(req.headers['content-length'])
  if (Number.isFinite(declaredLength) && declaredLength > spec.file.maxBytes + FRAMING_ALLOWANCE_BYTES) {
    req.resume()
    return Promise.reject(payloadTooLargeError(spec.file.tooLargeMessage))
  }

  let parser: busboy.Busboy
  try {
    parser = busboy({
      headers: req.headers,
      defCharset: 'utf8',
      limits: {
        files: 1,
        fields: spec.fields.length,
        // busboy reports this limit when the count REACHES it, so one more than the parts we expect.
        parts: spec.fields.length + 2,
        fieldSize: FIELD_MAX_BYTES,
        // Reported on reaching it as well, and a file of exactly maxBytes is allowed.
        fileSize: spec.file.maxBytes + 1,
      },
    })
  } catch {
    return Promise.reject(notMultipart())
  }

  return new Promise((resolve, reject) => {
    const fields: Record<string, string> = {}
    let file: UploadedFile | null = null
    let tempPath: string | null = null
    let tempStream: WriteStream | null = null
    let fileDone: Promise<void> = Promise.resolve()
    let settled = false

    const dispose = async (): Promise<void> => {
      const path = tempPath
      const stream = tempStream
      tempPath = null
      tempStream = null
      if (stream && !stream.closed) {
        // The file may still be opening: wait until the stream has really let go of it, or the unlink comes too early.
        await new Promise<void>((done) => {
          stream.once('close', () => done())
          stream.destroy()
        })
      }
      if (path) {
        await unlink(path).catch(() => {
          // Already gone.
        })
      }
    }

    const abort = (error: AppError): void => {
      if (settled) return
      settled = true
      // Stop parsing, but read (and discard) the rest, so that the answer reaches the client.
      req.unpipe(parser)
      req.resume()
      void dispose().finally(() => reject(error))
    }

    parser.on('field', (name, value, info) => {
      if (!spec.fields.includes(name)) {
        abort(validationError({ [name]: 'Невідоме поле форми' }))
      } else if (info.valueTruncated || info.nameTruncated) {
        abort(payloadTooLargeError('Поле форми завелике'))
      } else {
        fields[name] = value
      }
    })

    parser.on('file', (name, stream) => {
      if (name !== spec.file.name) {
        stream.resume()
        abort(validationError({ [name]: 'Невідоме поле форми' }))
        return
      }
      stream.on('limit', () => abort(payloadTooLargeError(spec.file.tooLargeMessage)))

      if (spec.file.storage === 'memory') {
        const chunks: Buffer[] = []
        fileDone = new Promise<void>((done) => {
          stream.on('data', (chunk: Buffer) => chunks.push(chunk))
          stream.on('end', () => {
            const bytes = Buffer.concat(chunks)
            if (bytes.length > 0 && !stream.truncated) {
              file = { kind: 'memory', bytes }
            }
            done()
          })
        })
        return
      }

      const path = join(spec.tmpDir, `mataink-upload-${randomUUID()}`)
      tempPath = path
      // "wx": never overwrite; 0o600: readable by the server only.
      const out = createWriteStream(path, { flags: 'wx', mode: 0o600 })
      tempStream = out
      let size = 0
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length
      })
      fileDone = new Promise<void>((done) => {
        out.on('error', () => {
          abort(new AppError(500, 'INTERNAL_ERROR', 'Щось пішло не так. Спробуйте пізніше'))
          done()
        })
        out.on('finish', () => {
          if (size > 0 && !stream.truncated) {
            file = { kind: 'disk', path, size }
          }
          done()
        })
      })
      stream.pipe(out)
    })

    parser.on('filesLimit', () => abort(validationError({ [spec.file.name]: MEDIA_MESSAGES.tooManyFiles })))
    parser.on('fieldsLimit', () => abort(validationError()))
    parser.on('partsLimit', () => abort(validationError()))
    parser.on('error', () => abort(validationError()))

    parser.on('close', () => {
      void fileDone.then(async () => {
        if (settled) return
        settled = true
        if (!file && spec.file.required) {
          await dispose()
          reject(validationError({ [spec.file.name]: MEDIA_MESSAGES.fileRequired }))
          return
        }
        resolve({ fields, file, dispose })
      })
    })

    // A client that goes away in the middle of an upload.
    req.on('error', () => abort(validationError()))
    req.on('aborted', () => abort(validationError()))
    req.pipe(parser)
  })
}
