import express from 'express'
import type { Express } from 'express'
import type { HealthResponse } from '@mataink/shared'

export function createApp(): Express {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json())

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok' }
    res.json(body)
  })

  return app
}
