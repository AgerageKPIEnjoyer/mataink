// Loads db/init/99_dev_seed.sql into a database that has no content yet. FOR DEMO AND DEVELOPMENT ONLY: the accounts
// have published passwords. The docker compose service "demo-init" (profile "demo") runs it; for development:
//   npm run seed:demo      then: npm run seed:media
// The images the data refers to are uploaded separately by scripts/seed-media.mjs.
// Every run also gives reader@ and emilia@ a few sample notifications, each of them only while they have none, and
// reader@ a sample library, only while it has never had one.
import { readFileSync } from 'node:fs'
import process from 'node:process'
import pg from 'pg'

const SEED_FILE = new URL('../db/init/99_dev_seed.sql', import.meta.url)

const connectionString = process.env.DATABASE_URL?.trim()
if (!connectionString) {
  console.error('DATABASE_URL is required (copy .env.example to .env)')
  process.exit(1)
}

// Written like the ones of the API. Dated days back, so that nothing takes them for news that is still to be sent.
// There is no «новий епізод» sample: those appear when an episode of a comic in somebody's library is published.
const SAMPLE_NOTIFICATIONS = `
  INSERT INTO notification (user_id, type, message, is_read, created_at)
  SELECT u.id, s.type, s.message, s.is_read, now() - make_interval(days => s.days_ago)
    FROM users u
    JOIN (VALUES
      ('reader@mataink.local', 'payment', 'Баланс поповнено на 100 монет', true, 6),
      ('reader@mataink.local', 'payment', 'Не вдалося поповнити баланс на 500 монет: оплату відхилено', false, 3),
      ('reader@mataink.local', 'payment', 'Баланс поповнено на 500 монет', false, 2),
      ('emilia@mataink.local', 'moderation',
       E'Епізод 23 «Кордон» коміксу «Ascend of Titanblade» повернено на доопрацювання\nКоментар модератора: Репліки на третій сторінці перекриті малюнком. Виправте, будь ласка.',
       true, 7),
      ('emilia@mataink.local', 'moderation',
       'Епізод 23 «Кордон» коміксу «Ascend of Titanblade» схвалено й опубліковано', false, 5),
      ('emilia@mataink.local', 'moderation',
       'Епізод 24 «Повернення» коміксу «Ascend of Titanblade» схвалено й опубліковано', false, 2)
    ) AS s(email, type, message, is_read, days_ago) ON lower(u.email) = s.email
   -- Looked at once for the whole statement, so all samples of a user are added together or not at all.
   WHERE NOT EXISTS (SELECT 1 FROM notification n WHERE n.user_id = u.id)`

// Comics 1 to 3 of the seed. «Only while it has never had one» means no row of reader_comic at all: nothing else writes
// such a row for reader@, and removing from the library keeps the row, so an emptied library stays empty.
const SAMPLE_LIBRARY = `
  INSERT INTO reader_comic (user_id, comic_id, in_library, added_at)
  SELECT u.id, c.id, true, now() - make_interval(days => s.days_ago)
    FROM users u
   CROSS JOIN (VALUES
      (1, 'Ascend of Titanblade', 2),
      (2, 'Midnight Meridian', 4),
      (3, 'Runes of Aeloria', 6)
    ) AS s(comic_id, title, days_ago)
    JOIN comic c ON c.id = s.comic_id AND c.title = s.title AND c.status = 'published' AND NOT c.is_hidden
   WHERE lower(u.email) = 'reader@mataink.local'
     AND NOT EXISTS (SELECT 1 FROM reader_comic rc WHERE rc.user_id = u.id)`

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
  const samples = await db.query(SAMPLE_NOTIFICATIONS)
  console.log(`Sample notifications added: ${samples.rowCount}`)
  const library = await db.query(SAMPLE_LIBRARY)
  console.log(`Sample library entries added: ${library.rowCount}`)
} catch (error) {
  console.error(`seed:demo failed: ${error.name}: ${error.message}`)
  process.exitCode = 1
} finally {
  await db.end().catch(() => {})
}
