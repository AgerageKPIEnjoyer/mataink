// The access token is kept only in memory (never in localStorage), so it disappears on reload.
// The session is then restored with the HttpOnly refresh cookie.
let accessToken: string | null = null
let receivedAt = 0

export const getAccessToken = (): string | null => accessToken

export const setAccessToken = (token: string | null): void => {
  accessToken = token
  receivedAt = Date.now()
}

/** The times of a JWT, in seconds. Only read here: whether the token is genuine is for the server to decide. */
function readTimes(token: string): { iat?: number; exp?: number } {
  try {
    const payload = token.split('.')[1] ?? ''
    const times = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { iat?: unknown; exp?: unknown }
    return {
      iat: typeof times.iat === 'number' ? times.iat : undefined,
      exp: typeof times.exp === 'number' ? times.exp : undefined,
    }
  } catch {
    return {}
  }
}

/**
 * How many seconds the access token still has, or null when there is none or it cannot be told. Its lifetime
 * (exp − iat) is counted from the moment it arrived here, so a wrong clock of this computer does not matter.
 */
export function accessTokenSecondsLeft(): number | null {
  if (!accessToken) return null
  const { iat, exp } = readTimes(accessToken)
  if (exp === undefined) return null
  return iat === undefined ? exp - Date.now() / 1000 : exp - iat - (Date.now() - receivedAt) / 1000
}
