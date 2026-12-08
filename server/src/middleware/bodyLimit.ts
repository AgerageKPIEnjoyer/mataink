// The body parsers of Express read a body they refuse to its very end, however large it is and however slowly it
// comes, before they report the error. So a body that is too large, or whose length is not announced, is refused here,
// before a parser touches it; the error handler then reads no more of it than refusal.ts allows. Put it before every
// parser, and give the parsers `inflate: false`, so that the announced length is what they would read.
import type { Request, RequestHandler } from 'express'
import { AppError, payloadTooLargeError } from '../errors.js'

/** The largest JSON document and webhook message the API accepts. */
export const SMALL_BODY_MAX_BYTES = 10 * 1024

const lengthRequiredError = () => new AppError(411, 'VALIDATION_ERROR', 'Запит без указаної довжини не приймається')

export function limitSmallBody(applies: (req: Request) => boolean = () => true): RequestHandler {
  return (req, _res, next) => {
    if (!applies(req)) {
      next()
    } else if (req.headers['transfer-encoding'] !== undefined) {
      next(lengthRequiredError())
    } else if (Number(req.headers['content-length']) > SMALL_BODY_MAX_BYTES) {
      next(payloadTooLargeError('Запит занадто великий'))
    } else {
      next()
    }
  }
}
