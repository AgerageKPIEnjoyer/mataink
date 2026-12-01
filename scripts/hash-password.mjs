// Prints a bcrypt hash for db/init/03_moderator.sql. Run from the repository root after "npm install":
//   node scripts/hash-password.mjs "<password>"
import process from 'node:process'
import bcrypt from 'bcrypt'

// Must match BCRYPT_COST in server/src/services/securityService.ts.
const COST = 12

const password = process.argv[2]
if (!password) {
  console.error('Usage: node scripts/hash-password.mjs "<password>"')
  process.exit(1)
}
if (new TextEncoder().encode(password).length > 72) {
  console.error('The password is too long: bcrypt ignores everything after 72 bytes.')
  process.exit(1)
}
console.log(await bcrypt.hash(password, COST))
