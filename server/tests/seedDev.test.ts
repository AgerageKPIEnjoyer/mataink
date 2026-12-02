// db/init/99_dev_seed.sql applied to a clean temporary database (not the shared test database).
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcrypt'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testDatabaseUrl } from './testDb.js'

const INIT_DIR = fileURLToPath(new URL('../../db/init/', import.meta.url))
const SEED_DB = 'mataink_seed_test'

let admin: pg.Client
let db: pg.Client

const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> => {
  const result = await db.query<{ value: T }>(sql, params)
  return result.rows[0]!.value
}

beforeAll(async () => {
  const adminUrl = new URL(testDatabaseUrl())
  adminUrl.pathname = '/postgres'
  admin = new pg.Client({ connectionString: adminUrl.toString() })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(SEED_DB)} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(SEED_DB)}`)

  const seedUrl = new URL(adminUrl)
  seedUrl.pathname = `/${SEED_DB}`
  db = new pg.Client({ connectionString: seedUrl.toString() })
  await db.connect()
  // Applying every script in order is the point: this is what a fresh volume does. A SQL error fails the test.
  for (const script of readdirSync(INIT_DIR).filter((name) => name.endsWith('.sql')).sort()) {
    await db.query(readFileSync(`${INIT_DIR}${script}`, 'utf8'))
  }
})

afterAll(async () => {
  await db?.end()
  await admin?.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(SEED_DB)} WITH (FORCE)`)
  await admin?.end()
})

describe('dev seed: accounts', () => {
  it('creates the dev users and leaves the moderator to 03_moderator.sql', async () => {
    expect(await scalar<number>("SELECT count(*)::int AS value FROM users WHERE role = 'moderator'")).toBe(1)
    expect(await scalar<number>("SELECT count(*)::int AS value FROM users WHERE nickname = 'Pedro'")).toBe(1)
    expect(await scalar<number>("SELECT count(*)::int AS value FROM users WHERE role = 'reader'")).toBe(10)
  })

  it('makes Emilia an author with 300 coins and reader@ a plain reader', async () => {
    const { rows } = await db.query(
      `SELECT u.email, u.balance, a.user_id IS NOT NULL AS is_author
         FROM users u LEFT JOIN author_profile a ON a.user_id = u.id
        WHERE u.email IN ('emilia@mataink.local', 'reader@mataink.local') ORDER BY u.email`,
    )
    expect(rows).toEqual([
      { email: 'emilia@mataink.local', balance: 300, is_author: true },
      { email: 'reader@mataink.local', balance: 100, is_author: false },
    ])
  })

  it('has the passwords written in README.md', async () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
    for (const [email, password] of [
      ['emilia@mataink.local', 'Emilia2026'],
      ['reader@mataink.local', 'Reader2026'],
      ['fan1@mataink.local', 'Reader2026'],
    ] as const) {
      const hash = await scalar<string>('SELECT password_hash AS value FROM users WHERE email = $1', [email])
      expect(await bcrypt.compare(password, hash), email).toBe(true)
      expect(readme).toContain(password)
    }
  })
})

describe('dev seed: catalog', () => {
  it('has 5 published comics and 1 draft, each with 1-3 genres and credits', async () => {
    expect(await scalar<number>('SELECT count(*)::int AS value FROM comic')).toBe(6)
    expect(await scalar<number>("SELECT count(*)::int AS value FROM comic WHERE status = 'published' AND NOT is_hidden")).toBe(5)
    const { rows } = await db.query<{ genres: number; credits: number }>(
      `SELECT (SELECT count(*)::int FROM comic_genre g WHERE g.comic_id = c.id) AS genres,
              (SELECT count(*)::int FROM comic_credit r WHERE r.comic_id = c.id) AS credits
         FROM comic c`,
    )
    expect(rows.every((row) => row.genres >= 1 && row.genres <= 3 && row.credits >= 1)).toBe(true)
  })

  it('has the episodes of Ascend of Titanblade as specified', async () => {
    const { rows } = await db.query<{ number: number; status: string; access_type: string; price: number | null }>(
      `SELECT e.number, e.status, e.access_type, e.price
         FROM episode e JOIN comic c ON c.id = e.comic_id
        WHERE c.title = 'Ascend of Titanblade' ORDER BY e.number`,
    )
    expect(rows).toHaveLength(25)
    expect(rows.filter((row) => row.status === 'published')).toHaveLength(24)
    expect(rows[24]).toMatchObject({ number: 25, status: 'on_moderation' })
    expect(rows.filter((row) => row.access_type === 'free').map((row) => row.number)).toEqual([1, 3, 10, 24])
    expect(rows[1]).toMatchObject({ access_type: 'paid', price: 10 })
    expect(rows[3]).toMatchObject({ access_type: 'paid', price: 10 })
  })

  it('has 3-5 published episodes for the other comics, with one scheduled and one hidden episode', async () => {
    const { rows } = await db.query<{ title: string; published: number }>(
      `SELECT c.title, count(*) FILTER (WHERE e.status = 'published')::int AS published
         FROM comic c JOIN episode e ON e.comic_id = c.id
        WHERE c.title <> 'Ascend of Titanblade' AND c.status = 'published' GROUP BY c.title`,
    )
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.published >= 3 && row.published <= 5)).toBe(true)
    expect(await scalar<number>("SELECT count(*)::int AS value FROM episode WHERE status = 'approved' AND publish_at > now()")).toBe(1)
    expect(await scalar<number>('SELECT count(*)::int AS value FROM episode WHERE is_hidden')).toBe(1)
  })

  it('gives every episode 5-7 pages that point to the few shared page objects', async () => {
    const { rows } = await db.query<{ pages: number }>('SELECT count(*)::int AS pages FROM episode_page GROUP BY episode_id')
    expect(rows).toHaveLength(43)
    expect(rows.every((row) => row.pages >= 5 && row.pages <= 7)).toBe(true)

    const keys = await db.query<{ storage_key: string }>('SELECT DISTINCT storage_key FROM episode_page')
    expect(keys.rows.length).toBeLessThanOrEqual(6 * 8)
    expect(keys.rows.every((row) => /^pages\/[a-z-]+\/[1-8]$/.test(row.storage_key))).toBe(true)
  })

  it('uses deterministic covers and previews', async () => {
    const covers = await db.query<{ cover_url: string }>('SELECT cover_url FROM comic ORDER BY id')
    expect(covers.rows.map((row) => row.cover_url)).toContain('covers/ascend-of-titanblade')
    const previews = await db.query<{ preview_url: string }>('SELECT DISTINCT preview_url FROM episode')
    expect(previews.rows.every((row) => /^previews\/[a-z-]+\/[1-6]$/.test(row.preview_url))).toBe(true)
  })
})

describe('dev seed: ratings, likes and purchases', () => {
  it('rates Ascend 4.6 on average', async () => {
    const { rows } = await db.query(
      `SELECT round(avg(rating), 1)::float8 AS average, count(rating)::int AS ratings
         FROM reader_comic rc JOIN comic c ON c.id = rc.comic_id WHERE c.title = 'Ascend of Titanblade'`,
    )
    expect(rows[0]).toEqual({ average: 4.6, ratings: 8 })
  })

  it('has likes, more on the earlier episodes', async () => {
    const { rows } = await db.query<{ number: number; likes: number }>(
      `SELECT e.number, count(*)::int AS likes
         FROM reader_episode r JOIN episode e ON e.id = r.episode_id JOIN comic c ON c.id = e.comic_id
        WHERE c.title = 'Ascend of Titanblade' AND r.is_liked GROUP BY e.number ORDER BY e.number`,
    )
    expect(rows[0]).toEqual({ number: 1, likes: 9 })
    expect(rows.map((row) => row.likes)).toEqual([...rows.map((row) => row.likes)].sort((a, b) => b - a))
  })

  it('records the two purchases of reader@ with a matching ledger and author earnings', async () => {
    expect(await scalar<number>('SELECT count(*)::int AS value FROM reader_episode WHERE purchased_at IS NOT NULL')).toBe(2)
    expect(await scalar<number>("SELECT -sum(coins)::int AS value FROM fin_transaction WHERE type = 'purchase' AND status = 'completed'")).toBe(20)
    expect(await scalar<number>('SELECT earned_coins AS value FROM author_profile')).toBe(20)
  })
})

describe('dev seed: search', () => {
  const find = async (q: string) => {
    const { rows } = await db.query<{ title: string }>(
      "SELECT title FROM comic WHERE search_vector @@ websearch_to_tsquery('uk_en', $1) ORDER BY id",
      [q],
    )
    return rows.map((row) => row.title)
  }

  it('finds the whole word Titan, but not part of Titanblade', async () => {
    expect(await find('titan')).toEqual(['Ascend of Titanblade'])
    expect(await find('titanblade')).toEqual(['Ascend of Titanblade'])
  })

  it('finds an author name and a title', async () => {
    expect(await find('Kaelen')).toEqual(['Echoes of the Void'])
    expect(await find('meridian')).toEqual(['Midnight Meridian'])
  })

  it('finds Ukrainian words in other forms than the text', async () => {
    expect(await find('супергерой')).toEqual(['Ascend of Titanblade'])
    expect(await find('рятувати')).toEqual(['Ascend of Titanblade'])
    expect(await find('зникнення')).toEqual(['Midnight Meridian'])
    expect(await find('дракон')).toEqual(['Runes of Aeloria'])
  })
})
