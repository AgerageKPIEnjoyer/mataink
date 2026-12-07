import { ApiError, GENERIC_ERROR_MESSAGE } from '../api/http.ts'

/** A readable message for anything a request can throw. */
export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : GENERIC_ERROR_MESSAGE
