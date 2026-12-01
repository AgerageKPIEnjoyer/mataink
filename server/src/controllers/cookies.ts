/**
 * Value of one cookie from the Cookie request header. Enough for our single cookie, whose value is base64url
 * and therefore never encoded.
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=')
    if (separator !== -1 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim() || undefined
    }
  }
  return undefined
}
