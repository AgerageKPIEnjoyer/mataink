// Integration tests that need a running storage service; not part of "npm test".
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.itest.ts'],
    environment: 'node',
    setupFiles: ['tests/loadEnv.ts'],
  },
})
