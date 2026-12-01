// Where to go after logging in. The target comes only from the router state set by RequireAuth, never from the URL,
// and must be a path inside this application.
export function getRedirectPath(state: unknown): string {
  const from = typeof state === 'object' && state !== null && 'from' in state ? state.from : undefined
  // "//host" and "/\host" are addresses of another site for a browser.
  if (typeof from !== 'string' || !/^\/(?![/\\])/.test(from) || /^\/(login|register)([/?#]|$)/.test(from)) {
    return '/'
  }
  return from
}
