// Tests use their own database on the same PostgreSQL server, so development data is never touched.
const TEST_SUFFIX = '_test'

export function testDatabaseUrl(): string {
  const configured = process.env.DATABASE_URL
  if (!configured) {
    throw new Error('DATABASE_URL is required (see .env.example)')
  }
  const url = new URL(configured)
  if (!url.pathname.endsWith(TEST_SUFFIX)) {
    url.pathname += TEST_SUFFIX
  }
  return url.toString()
}
