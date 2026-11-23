import { createApp } from './app.js'
import { loadConfig } from './config/env.js'

const config = loadConfig()
createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`)
})
