// The web server in front of the API must not keep answers of /api: the comic page, the episode list and the rating
// hold the viewer's own state, and the API says so with Cache-Control, which nginx passes on as it is.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const config = readFileSync(fileURLToPath(new URL('../../client/nginx.conf', import.meta.url)), 'utf8')

/** The text between the braces of `location <path> { … }` (the config has no nested blocks inside a location). */
function locationBlock(path: string): string {
  const start = config.indexOf(`location ${path} {`)
  expect(start, `location ${path} is in nginx.conf`).toBeGreaterThanOrEqual(0)
  return config.slice(start, config.indexOf('}', start))
}

/** The config without its comments, so that a word in a comment does not count. */
const directives = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n')

describe('nginx.conf', () => {
  it('has no cache of proxied answers anywhere', () => {
    expect(directives(config)).not.toMatch(/proxy_cache|proxy_store|fastcgi_cache|uwsgi_cache|scgi_cache/)
  })

  it('passes /api through without caching headers of its own', () => {
    const api = directives(locationBlock('/api/'))

    expect(api).toMatch(/proxy_pass\s/)
    expect(api).not.toMatch(/\bexpires\b/)
    expect(api).not.toMatch(/add_header\s+Cache-Control/i)
    expect(api).not.toMatch(/proxy_ignore_headers|proxy_hide_header/)
  })
})
