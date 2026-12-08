// Loads db/init/99_dev_seed.sql into a database that has no content yet. FOR DEMO AND DEVELOPMENT ONLY: the accounts
// have published passwords. The docker compose service "demo-init" (profile "demo") runs it; for development:
//   npm run seed:demo      then: npm run seed:media
// The images the data refers to are uploaded separately by scripts/seed-media.mjs.
import { readFileSync } from 'node:fs'
import process from 'node:process'
import pg from 'pg'

const SEED_FILE = new URL('../db/init/99_dev_seed.sql', import.meta.url)

const connectionString = process.env.DATABASE_URL?.trim()
if (!connectionString) {
  console.error('DATABASE_URL is required (copy .env.example to .env)')
  process.exit(1)
}

const db = new pg.Client({ connectionString })
try {
  await db.connect()
  // The seed uses fixed ids and e-mails, so it goes only into a database without comics and without its first user.
  const { rows } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM comic)
         OR EXISTS (SELECT 1 FROM users WHERE lower(email) = 'emilia@mataink.local') AS filled`,
  )
  if (rows[0].filled) {
    console.log('The database already has content; the demo data is not loaded again')
  } else {
    // One script with its own BEGIN and COMMIT: all of it or nothing.
    await db.query(readFileSync(SEED_FILE, 'utf8'))
    console.log('Demo data loaded')
  }
} catch (error) {
  console.error(`seed:demo failed: ${error.name}: ${error.message}`)
  process.exitCode = 1
} finally {
  await db.end().catch(() => {})
}
