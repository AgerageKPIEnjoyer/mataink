import type * as z from 'zod'
import { validationError } from '../errors.js'

/** Parses request input with a Zod schema; on failure throws a 400 with one message per field. */
export function parseInput<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const result = schema.safeParse(input ?? {})
  if (result.success) {
    return result.data
  }
  const fields: Record<string, string> = {}
  for (const issue of result.error.issues) {
    const field = issue.path[0]
    if (typeof field === 'string') {
      fields[field] ??= issue.message
    }
  }
  throw validationError(fields)
}
