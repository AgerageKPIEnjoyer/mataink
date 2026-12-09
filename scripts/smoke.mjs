// Smoke check of the running Docker stack with the demo data (docker compose --profile demo up), from the outside.
// IT CHANGES THE DATA: see WARNING below. Node built-ins only.
//   npm run sample:cbz                       once, writes the archive that is uploaded
//   npm run smoke -- --confirm               or set SMOKE_CONFIRM=1
//   npm run smoke -- --confirm --base http://localhost:8080
// Stops at the first failure, prints a table of the checks and exits with a non-zero code.
import { existsSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import process from 'node:process'
import { placeholderPng } from './placeholderPng.mjs'

const WARNING = `WARNING: this check changes the data of the running application. Every run adds a project (hidden at the
end, it stays in the database), moderation audit records, a purchase, notifications, a top-up of reader@ and a new
account smoke-…@mataink.local with a top-up of its own (it stays too; registration allows 10 per hour from one address).
Do not run it against the data you are going to show.`

const argument = (name) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}
const BASE = (argument('--base') ?? `http://localhost:${process.env.WEB_PORT || 8080}`).replace(/\/+$/, '')
const CBZ = new URL('../dev-assets/sample-episode.cbz', import.meta.url)
// The API's cap for a request body (nginx: client_max_body_size 210m).
const MAX_BODY_BYTES = 210 * 1024 * 1024

console.log(`${WARNING}\n`)
if (!process.argv.includes('--confirm') && process.env.SMOKE_CONFIRM !== '1') {
  console.error('Not run. Confirm with: npm run smoke -- --confirm   (or SMOKE_CONFIRM=1)')
  process.exit(2)
}
if (!existsSync(CBZ)) {
  console.error('dev-assets/sample-episode.cbz is missing. Create it with: npm run sample:cbz')
  process.exit(2)
}

// --- Helpers -----------------------------------------------------------------------------------------------------

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

/** One API request through nginx. `expected` is the status that must come back. */
async function api(method, path, { token, json, form, cookie, expected = 200 } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (cookie) headers.Cookie = cookie
  if (json) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE}${path}`, { method, headers, body: json ? JSON.stringify(json) : form })
  const text = await response.text()
  expect(response.status === expected, `${method} ${path}: ${response.status} instead of ${expected} ${text.slice(0, 200)}`)
  const isJson = response.headers.get('content-type')?.includes('application/json')
  return { body: isJson ? JSON.parse(text) : text, headers: response.headers }
}

const formWith = (field, bytes, filename, type, extra = {}) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(extra)) form.append(name, value)
  form.append(field, new Blob([bytes], { type }), filename)
  return form
}

/** Opens a signed link as a browser would and returns the content type. */
async function openImage(url) {
  const response = await fetch(url)
  const bytes = await response.arrayBuffer()
  const type = response.headers.get('content-type') ?? ''
  expect(response.status === 200, `image link answered ${response.status}`)
  expect(type.startsWith('image/') && bytes.byteLength > 0, `image link answered ${type}, ${bytes.byteLength} bytes`)
  return type
}

/** True when something accepts TCP connections on the local port. */
const isOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (open) => {
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(2000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })

/** Announces a body of the given size, sends none of it, and returns the status of the answer. */
const statusForDeclaredBody = (path, bytes) =>
  new Promise((resolve, reject) => {
    const req = httpRequest(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': bytes },
    })
    req.setTimeout(10_000, () => req.destroy(new Error('no answer')))
    req.once('response', (res) => {
      resolve(res.statusCode)
      req.destroy()
    })
    req.once('error', reject)
    req.flushHeaders()
  })

async function login(email, password) {
  const { body, headers } = await api('POST', '/api/auth/login', { json: { email, password } })
  const setCookie = headers.getSetCookie()[0] ?? ''
  return { token: body.accessToken, user: body.user, setCookie, cookie: setCookie.split(';')[0] }
}

// --- Checks ------------------------------------------------------------------------------------------------------

const results = []
async function check(name, work) {
  const started = Date.now()
  try {
    const detail = await work()
    results.push({ check: name, result: 'ok', ms: Date.now() - started, detail: detail ?? '' })
  } catch (error) {
    const cause = error.cause?.code ? ` (${error.cause.code})` : ''
    results.push({ check: name, result: 'FAIL', ms: Date.now() - started, detail: `${error.message}${cause}` })
    throw error
  }
}

const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ')
const smokeTitle = `Smoke check ${stamp}`
let author
let comicId

async function run() {
  await check('API health through nginx', async () => {
    const { body } = await api('GET', '/api/health')
    expect(body.status === 'ok', 'unexpected body')
  })

  await check('SPA, fallback and caching', async () => {
    const page = await fetch(`${BASE}/comics/1`)
    const html = await page.text()
    expect(page.status === 200 && html.includes('id="root"'), 'a route of the SPA did not return index.html')
    expect(page.headers.get('cache-control') === 'no-cache', 'index.html must not be cached')
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    expect(script, 'no script in index.html')
    const asset = await fetch(`${BASE}${script}`, { headers: { 'Accept-Encoding': 'gzip' } })
    await asset.arrayBuffer()
    expect(asset.headers.get('cache-control')?.includes('immutable'), 'hashed assets must be cached')
    expect(asset.headers.get('content-encoding') === 'gzip', 'scripts must be compressed')
    expect((await fetch(`${BASE}/assets/missing.js`)).status === 404, 'a missing asset must be 404')
  })

  await check('Security headers', async () => {
    const page = await fetch(`${BASE}/`)
    await page.text()
    expect(page.headers.get('x-content-type-options') === 'nosniff', 'static: nosniff missing')
    expect(page.headers.get('x-frame-options') === 'DENY', 'static: X-Frame-Options missing')
    expect(!/\d/.test(page.headers.get('server') ?? ''), 'nginx shows its version')
    const { headers } = await api('GET', '/api/health')
    expect(headers.get('content-security-policy'), 'API: helmet headers missing')
    expect(!headers.get('x-powered-by'), 'API: X-Powered-By present')
  })

  await check('Filer (8888) and master (9333) closed', async () => {
    for (const port of [8888, 9333]) {
      expect(!(await isOpen(port)), `port ${port} accepts connections on this computer`)
    }
  })

  await check('Body over 210 MiB refused by nginx', async () => {
    const status = await statusForDeclaredBody('/api/author/episodes/1/archive', MAX_BODY_BYTES + 1)
    expect(status === 413, `status ${status}`)
  })

  await check('Bad token: clean 401, also with a body', async () => {
    await api('GET', '/api/auth/me', { token: 'not-a-token', expected: 401 })
    const form = formWith('archive', Buffer.alloc(8 * 1024 * 1024), 'big.cbz', 'application/zip')
    const { body } = await api('POST', '/api/author/episodes/1/archive', { token: 'not-a-token', form, expected: 401 })
    expect(body.error?.code, 'the answer is not the API error')
    return '8 MiB body'
  })

  await check('Login, cookie flags and refresh', async () => {
    const reader = await login('reader@mataink.local', 'Reader2026')
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Path=/api/auth']) {
      expect(reader.setCookie.includes(flag), `cookie without ${flag}`)
    }
    const { body } = await api('POST', '/api/auth/refresh', { cookie: reader.cookie })
    expect(body.accessToken, 'no new access token')
    return /;\s*Secure/i.test(reader.setCookie) ? 'cookie is Secure' : 'cookie is NOT Secure (COOKIE_SECURE=false)'
  })

  let ascend
  await check('Catalog (demo data)', async () => {
    const { body } = await api('GET', '/api/comics')
    expect(body.total > 0, 'the catalog is empty: start with --profile demo')
    ascend = body.items.find((comic) => comic.title === 'Ascend of Titanblade')
    expect(ascend, 'the demo comic "Ascend of Titanblade" is missing')
    return `${body.total} comics`
  })

  await check('Signed image link; tampered and unsigned refused', async () => {
    const url = new URL(ascend.coverUrl)
    const type = await openImage(url)
    const tampered = new URL(url)
    const signature = tampered.searchParams.get('X-Amz-Signature')
    tampered.searchParams.set('X-Amz-Signature', `${signature.slice(0, -1)}${signature.endsWith('0') ? '1' : '0'}`)
    expect((await fetch(tampered)).status === 403, 'a tampered link was accepted')
    const unsigned = `${url.origin}${url.pathname}`
    expect((await fetch(unsigned)).status === 403, 'an unsigned read was accepted')
    expect((await fetch(unsigned, { method: 'PUT', body: 'x' })).status === 403, 'an unsigned write was accepted')
    expect((await fetch(unsigned, { method: 'DELETE' })).status === 403, 'an unsigned delete was accepted')
    return `${url.origin} ${type}`
  })

  await check('Guest: free episode open, paid locked', async () => {
    const free = (await api('GET', `/api/comics/${ascend.id}/episodes/1`)).body
    expect(free.locked === false && free.pages.length > 0, 'the free episode has no pages')
    await openImage(free.pages[0].url)
    const paid = (await api('GET', `/api/comics/${ascend.id}/episodes/4`)).body
    expect(paid.locked === true && !paid.pages, 'the paid episode is not locked')
    return `${free.pages.length} pages`
  })

  let episode
  await check('Author: project, episode, preview', async () => {
    author = await login('emilia@mataink.local', 'Emilia2026')
    const data = JSON.stringify({
      title: smokeTitle,
      synopsis: 'Automatic check of the deployment.',
      genreIds: [1],
      credits: [{ name: 'Smoke', role: 'Сценарист' }],
    })
    const cover = formWith('cover', placeholderPng(600, 900, 'smoke', 1), 'cover.png', 'image/png', { data })
    comicId = (await api('POST', '/api/author/comics', { token: author.token, form: cover, expected: 201 })).body.id
    episode = (
      await api('POST', `/api/author/comics/${comicId}/episodes`, {
        token: author.token,
        json: { title: 'Smoke episode', accessType: 'paid', price: 1 },
        expected: 201,
      })
    ).body
    const preview = formWith('preview', placeholderPng(160, 160, 'smoke', 1), 'preview.png', 'image/png')
    await api('PUT', `/api/author/episodes/${episode.id}/preview`, { token: author.token, form: preview, expected: 204 })
  })

  let pageCount
  await check('Author: CBZ upload through nginx, submit', async () => {
    const archive = formWith('archive', readFileSync(CBZ), 'sample-episode.cbz', 'application/zip')
    const { body } = await api('POST', `/api/author/episodes/${episode.id}/archive`, { token: author.token, form: archive })
    pageCount = body.pages.length
    expect(pageCount > 0, 'no pages were stored')
    await openImage(body.pages[0].url)
    const submitted = await api('POST', `/api/author/episodes/${episode.id}/submit`, { token: author.token })
    expect(submitted.body.status === 'on_moderation', `status ${submitted.body.status}`)
    return `${pageCount} pages`
  })

  await check('Moderator approves; guest finds it', async () => {
    const moderator = await login('moderator@mataink.local', 'Moderator2026')
    await api('POST', `/api/moderation/episodes/${episode.id}/verdict`, {
      token: moderator.token,
      json: { verdict: 'approve' },
    })
    const found = (await api('GET', `/api/comics?q=${encodeURIComponent(smokeTitle)}`)).body
    expect(found.items.some((comic) => comic.id === comicId), 'the published project is not in the catalog')
    const locked = (await api('GET', `/api/comics/${comicId}/episodes/${episode.number}`)).body
    expect(locked.locked === true, 'the paid episode is open to a guest')
  })

  await check('Sandbox top-up, purchase, reading', async () => {
    const reader = await login('reader@mataink.local', 'Reader2026')
    const { token } = reader
    const { packages, paymentMode } = (await api('GET', '/api/coin-packages')).body
    expect(paymentMode === 'sandbox', 'PAYMENT_SANDBOX=true is needed')
    const payment = (
      await api('POST', '/api/payments/top-up', {
        token,
        json: { packageId: packages[0].id, method: 'google_pay' },
        expected: 201,
      })
    ).body
    // The emulated gateway now calls the webhook of the API from inside the server container.
    await api('POST', `/api/sandbox/payments/${payment.providerPaymentId}/complete`, {
      token,
      json: { outcome: 'succeeded' },
    })
    const status = (await api('GET', `/api/payments/${payment.transactionId}`, { token })).body.status
    expect(status === 'completed', `payment is ${status}`)
    const path = `/api/comics/${comicId}/episodes/${episode.number}`
    await api('POST', `${path}/purchase`, { token, json: { expectedPrice: 1 } })
    const bought = (await api('GET', path, { token })).body
    expect(bought.locked === false && bought.pages.length === pageCount, 'the bought episode is not readable')
    await openImage(bought.pages[0].url)
    return `+${packages[0].coins} C, -1 C`
  })

  // A new account: the settings of the demo accounts are never changed.
  let newcomer
  await check('New account: change nickname', async () => {
    const suffix = Date.now().toString(36)
    const password = `Smoke-${suffix}-1`
    const registered = await api('POST', '/api/auth/register', {
      json: { email: `smoke-${suffix}@mataink.local`, password, passwordConfirm: password },
      expected: 201,
    })
    const token = registered.body.accessToken
    newcomer = token
    const nickname = `smoke_${suffix}`
    await api('PATCH', '/api/profile', { token, json: { nickname } })
    const me = (await api('GET', '/api/auth/me', { token })).body
    expect(me.nickname === nickname && me.memberSince, `the profile says ${me.nickname}`)
    const reader = await login('reader@mataink.local', 'Reader2026')
    const taken = { nickname: reader.user.nickname.toUpperCase() }
    const refused = await api('PATCH', '/api/profile', { token, json: taken, expected: 409 })
    expect(refused.body.error?.code === 'NICKNAME_TAKEN', `code ${refused.body.error?.code}`)
    return nickname
  })

  await check('New account: top-up shows up as a notification', async () => {
    const token = newcomer
    const unread = async () => (await api('GET', '/api/notifications/unread-count', { token })).body.unreadCount
    expect((await unread()) === 0, 'a new account has unread notifications')
    const { packages } = (await api('GET', '/api/coin-packages')).body
    const payment = (
      await api('POST', '/api/payments/top-up', {
        token,
        json: { packageId: packages[0].id, method: 'google_pay' },
        expected: 201,
      })
    ).body
    await api('POST', `/api/sandbox/payments/${payment.providerPaymentId}/complete`, {
      token,
      json: { outcome: 'succeeded' },
    })
    expect((await unread()) === 1, 'the counter does not show the payment')
    const { body, headers } = await api('GET', '/api/notifications', { token })
    expect(headers.get('cache-control') === 'no-store', 'notifications may be cached')
    const [latest] = body.items
    expect(latest?.type === 'payment' && !latest.isRead, 'no unread payment notification in the list')
    await api('POST', `/api/notifications/${latest.id}/read`, { token })
    expect((await unread()) === 0, 'the notification stayed unread')
    return latest.message
  })

  await check('New account: library add and remove', async () => {
    const token = newcomer
    const path = `/api/library/${ascend.id}`
    const library = async () => (await api('GET', '/api/library', { token })).body
    await api('PUT', path, { expected: 401 })
    await api('PUT', path, { token })
    await api('PUT', path, { token })
    const saved = await library()
    expect(saved.total === 1 && saved.items[0].id === ascend.id, `the library holds ${saved.total}`)
    const page = (await api('GET', `/api/comics/${ascend.id}`, { token })).body
    expect(page.libraryState === 'added', `the comic page says ${page.libraryState}`)
    await api('DELETE', path, { token })
    await api('DELETE', path, { token })
    expect((await library()).total === 0, 'the comic stayed in the library')
    return ascend.title
  })

  await check('New account: rate a comic, change and remove the rating', async () => {
    const token = newcomer
    const path = `/api/comics/${ascend.id}/rating`
    const page = async () => api('GET', `/api/comics/${ascend.id}`, { token })
    const before = (await page()).body
    await api('PUT', path, { json: { rating: 4 }, expected: 401 })
    await api('PUT', path, { token, json: { rating: 6 }, expected: 400 })
    const set = await api('PUT', path, { token, json: { rating: 4 } })
    expect(set.body.myRating === 4 && set.body.ratingsCount === before.ratingsCount + 1, 'the rating was not counted')
    expect(set.headers.get('cache-control') === 'private, no-store', 'the rating answer may be cached')
    const changed = await api('PUT', path, { token, json: { rating: 2 } })
    expect(changed.body.myRating === 2 && changed.body.ratingsCount === before.ratingsCount + 1, 'a change counted twice')
    const shown = await page()
    expect(shown.body.myRating === 2 && shown.body.averageRating === changed.body.averageRating, 'the page disagrees')
    expect(shown.headers.get('cache-control') === 'private, no-store', 'the comic page may be cached')
    const own = await api('PUT', `/api/comics/${comicId}/rating`, { token: author.token, json: { rating: 5 }, expected: 403 })
    expect(own.body.error?.code === 'FORBIDDEN', 'the author could rate the own comic')
    const removed = await api('DELETE', path, { token })
    expect(
      removed.body.myRating === null &&
        removed.body.ratingsCount === before.ratingsCount &&
        removed.body.averageRating === before.averageRating,
      'removing did not restore the numbers',
    )
    return `${before.averageRating} (${before.ratingsCount}) again`
  })

  await check('New account: like an episode, take the like back', async () => {
    const token = newcomer
    const listed = async () => (await api('GET', `/api/comics/${ascend.id}/episodes`, { token })).body.items
    const before = (await listed()).find((item) => item.number === 1)
    const path = `/api/comics/${ascend.id}/episodes/1/like`
    await api('PUT', path, { expected: 401 })
    const set = await api('PUT', path, { token })
    expect(set.body.liked === true && set.body.likesCount === before.likesCount + 1, 'the like was not counted')
    expect(set.headers.get('cache-control') === 'private, no-store', 'the like answer may be cached')
    const again = await api('PUT', path, { token })
    expect(again.body.likesCount === set.body.likesCount, 'a repeated like counted twice')
    const shown = (await listed()).find((item) => item.number === 1)
    expect(shown.liked === true && shown.likesCount === set.body.likesCount, 'the episode list disagrees')
    const locked = await api('PUT', `/api/comics/${ascend.id}/episodes/4/like`, { token, expected: 403 })
    expect(locked.body.error?.code === 'FORBIDDEN', 'a paid episode that is not bought could be liked')
    const own = await api('PUT', `/api/comics/${comicId}/episodes/${episode.number}/like`, {
      token: author.token,
      expected: 403,
    })
    expect(own.body.error?.code === 'FORBIDDEN', 'the author could like the own episode')
    const removed = await api('DELETE', path, { token })
    expect(removed.body.liked === false && removed.body.likesCount === before.likesCount, 'removing did not restore the count')
    return `${before.likesCount} likes again`
  })

  await check('New account: told about a new episode in the library', async () => {
    const token = newcomer
    await api('PUT', `/api/library/${comicId}`, { token })
    const second = (
      await api('POST', `/api/author/comics/${comicId}/episodes`, {
        token: author.token,
        json: { title: 'Smoke sequel', accessType: 'free' },
        expected: 201,
      })
    ).body
    const preview = formWith('preview', placeholderPng(160, 160, 'smoke', 2), 'preview.png', 'image/png')
    await api('PUT', `/api/author/episodes/${second.id}/preview`, { token: author.token, form: preview, expected: 204 })
    const archive = formWith('archive', readFileSync(CBZ), 'sample-episode.cbz', 'application/zip')
    await api('POST', `/api/author/episodes/${second.id}/archive`, { token: author.token, form: archive })
    await api('POST', `/api/author/episodes/${second.id}/submit`, { token: author.token })
    const moderator = await login('moderator@mataink.local', 'Moderator2026')
    await api('POST', `/api/moderation/episodes/${second.id}/verdict`, {
      token: moderator.token,
      json: { verdict: 'approve' },
    })
    const [latest] = (await api('GET', '/api/notifications', { token })).body.items
    expect(latest?.type === 'new_episode' && latest.message.includes(smokeTitle), 'no notification about the episode')
    return latest.message
  })
}

let failed = false
try {
  await run()
} catch {
  failed = true
}

// The smoke project leaves the catalog even after a failure.
if (comicId) {
  try {
    await check('Cleanup: delete the smoke project', async () => {
      const { body } = await api('DELETE', `/api/author/comics/${comicId}`, { token: author.token })
      return body.result
    })
  } catch {
    failed = true
  }
}

console.table(results)
console.log(failed ? 'SMOKE CHECK FAILED' : `All ${results.length} checks passed against ${BASE}`)
process.exitCode = failed ? 1 : 0
