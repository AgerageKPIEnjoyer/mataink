// "npm test" needs PostgreSQL from docker compose: docker compose up -d --wait db
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/globalSetup.ts'],
    setupFiles: ['tests/loadEnv.ts'],
    // The test files share one database.
    fileParallelism: false,
    // Password hashing is deliberately slow.
    testTimeout: 30_000,
  },
})
