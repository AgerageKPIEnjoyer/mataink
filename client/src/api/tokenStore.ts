// The access token is kept only in memory (never in localStorage), so it disappears on reload.
// The session is then restored with the HttpOnly refresh cookie.
let accessToken: string | null = null

export const getAccessToken = (): string | null => accessToken

export const setAccessToken = (token: string | null): void => {
  accessToken = token
}
