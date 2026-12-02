import { MAX_ID } from '@mataink/shared'
import { notFoundError } from '../errors.js'

/** A positive integer from a URL segment. Anything else cannot name an existing item, so it is a 404. */
export function parseId(value: string | string[] | undefined): number {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) {
    throw notFoundError()
  }
  const id = Number(value)
  if (id > MAX_ID) {
    throw notFoundError()
  }
  return id
}
