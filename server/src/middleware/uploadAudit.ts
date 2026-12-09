// The log of refused uploads (ТЗ 4.5.2-02). A request that is refused while its multipart body is read - too large,
// a second file, an unknown field, a file that is missing, not a form at all - is recorded here with the same event
// as the refusals of the content check (upload_rejected), so that one upload leaves one record, whichever stage
// refused it. Only ids and codes are logged: never the name or the content of a file, an address or a token.
import type { Request } from 'express'
import { AppError } from '../errors.js'
import type { Logger } from '../logger.js'
import { readMultipart } from './multipart.js'
import type { MultipartSpec, ParsedForm } from './multipart.js'

export type UploadKind = 'cover' | 'preview' | 'page' | 'archive' | 'avatar'

/** readMultipart for a signed-in user: a refusal is logged once, then thrown again unchanged. */
export async function readUpload(
  logger: Logger,
  req: Request,
  spec: MultipartSpec,
  userId: number,
  kind: UploadKind,
): Promise<ParsedForm> {
  try {
    return await readMultipart(req, spec)
  } catch (error) {
    if (error instanceof AppError) {
      logger.warn('upload_rejected', { userId, kind, code: error.code, status: error.status })
    }
    throw error
  }
}
