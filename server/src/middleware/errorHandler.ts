// The only place where errors become HTTP responses. Stack traces and internal messages never reach clients.
import type { ErrorRequestHandler, Request, RequestHandler } from 'express'
import { ARCHIVE_MAX_BYTES } from '@mataink/shared'
import type { ApiErrorBody } from '@mataink/shared'
import { AppError, notFoundError, validationError } from '../errors.js'
import { describeError } from '../logger.js'
import type { Logger } from '../logger.js'

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(notFoundError())
}

// Errors of express.json() carry the HTTP status and a "type". Their messages can quote the request body,
// so they are neither logged nor sent back.
function fromBodyParser(error: unknown): AppError | null {
  if (typeof error !== 'object' || error === null || !('type' in error) || !('status' in error)) {
    return null
  }
  if (error.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Запит занадто великий')
  }
  return typeof error.status === 'number' && error.status >= 400 && error.status < 500 ? validationError() : null
}

/** More than the largest upload the API accepts, with its framing. The rest of a larger body is not waited for. */
const MAX_DISCARDED_BYTES = ARCHIVE_MAX_BYTES + 10 * 1024 * 1024

/**
 * Reads and drops what is left of the request body. Uploads are refused (401, 404, 409, 413, 429) before their body has
 * arrived. For a client that asked for "Connection: close", as reverse proxies do, Node closes the connection as soon
 * as the answer is sent, while the client is still writing: it sees a broken connection (502 behind a proxy) instead of
 * the answer, and cannot react to it, e.g. by refreshing an expired token.
 */
function discardBody(req: Request): Promise<void> {
  if (req.complete || req.destroyed || Number(req.headers['content-length']) > MAX_DISCARDED_BYTES) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    let received = 0
    const done = (): void => {
      req.off('data', count).off('end', done).off('close', done).off('error', done)
      resolve()
    }
    const count = (chunk: Buffer): void => {
      received += chunk.length
      if (received > MAX_DISCARDED_BYTES) done()
    }
    // A client that stops sending is cut off by the request timeout of the server, which closes the stream.
    req.on('data', count).on('end', done).on('close', done).on('error', done)
    req.resume()
  })
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error)
      return
    }
    let appError = error instanceof AppError ? error : fromBodyParser(error)
    if (!appError) {
      logger.error('unhandled_error', { method: req.method, path: req.path, ...describeError(error) })
      appError = new AppError(500, 'INTERNAL_ERROR', 'Щось пішло не так. Спробуйте пізніше')
    }
    const body: ApiErrorBody = {
      error: { code: appError.code, message: appError.message, fields: appError.fields, details: appError.details },
    }
    const { status } = appError
    void discardBody(req).then(() => res.status(status).json(body))
  }
}
