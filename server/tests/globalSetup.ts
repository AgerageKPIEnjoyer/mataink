// Once per test run: recreates the test database from the SQL scripts in db/init (without the dev seed).
// Needs the db container, because the schema uses its Ukrainian dictionary: docker compose up -d --wait db
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import './loadEnv.js'
import { testDatabaseUrl } from './testDb.js'

const INIT_DIR = fileURLToPath(new URL('../../db/init/', import.meta.url))
const DEV_SEED_PREFIX = '99_'

async function withClient(connectionString: string, work: (client: pg.Client) => Promise<void>): Promise<void> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 })
  try {
    await client.connect()
  } catch (cause) {
    throw new Error('Cannot reach PostgreSQL. Start it first: docker compose up -d --wait db', { cause })
  }
  try {
    await work(client)
  } finally {
    await client.end()
  }
}

export default async function setup(): Promise<void> {
  const testUrl = testDatabaseUrl()
  const adminUrl = new URL(testUrl)
  const database = adminUrl.pathname.slice(1)
  // This database gets dropped, so be strict about its name.
  if (!/^[a-z0-9_]+_test$/.test(database)) {
    throw new Error('The test database name must end with "_test"')
  }
  adminUrl.pathname = '/postgres'

  await withClient(adminUrl.toString(), async (client) => {
    // A database name cannot be a query parameter; it is validated above and quoted.
    const quoted = client.escapeIdentifier(database)
    await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`)
    await client.query(`CREATE DATABASE ${quoted}`)
  })

  const scripts = readdirSync(INIT_DIR)
    .filter((name) => name.endsWith('.sql') && !name.startsWith(DEV_SEED_PREFIX))
    .sort()

  await withClient(testUrl, async (client) => {
    for (const script of scripts) {
      await client.query(readFileSync(`${INIT_DIR}${script}`, 'utf8'))
    }
  })
}
