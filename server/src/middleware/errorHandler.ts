// The only place where errors become HTTP responses. Stack traces and internal messages never reach clients.
import type { ErrorRequestHandler, RequestHandler } from 'express'
import type { ApiErrorBody } from '@mataink/shared'
import { AppError, notFoundError, validationError } from '../errors.js'
import { describeError } from '../logger.js'
import type { Logger } from '../logger.js'
import { DEFAULT_DRAIN_LIMITS, sendRefusal } from './refusal.js'
import type { DrainLimits } from './refusal.js'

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

export function createErrorHandler(logger: Logger, drain: DrainLimits = DEFAULT_DRAIN_LIMITS): ErrorRequestHandler {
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
    void sendRefusal(req, res, appError.status, body, drain)
  }
}
