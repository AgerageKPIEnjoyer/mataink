// Precedence: variables already set in the shell, then .env, then the local-development values in .env.example.
// (process.loadEnvFile never overrides a variable that is already set.)
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

for (const name of ['../../.env', '../../.env.example']) {
  const path = fileURLToPath(new URL(name, import.meta.url))
  if (existsSync(path)) {
    process.loadEnvFile(path)
  }
}
