// System log (ТЗ 4.5.2-02): one JSON object per line, written to the console and to <logDir>/app.log.
// Callers pass only identifiers such as userId and ip. Never pass e-mails, passwords, tokens, cookies or card data.
import { createWriteStream, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export type LogLevel = 'info' | 'warn' | 'error'
export type LogDetails = Record<string, string | number | boolean | null | undefined>

export interface Logger {
  info(event: string, details?: LogDetails): void
  warn(event: string, details?: LogDetails): void
  error(event: string, details?: LogDetails): void
}

export function createLoggerWithSink(sink: (level: LogLevel, line: string) => void): Logger {
  const write = (level: LogLevel, event: string, details: LogDetails = {}): void => {
    sink(level, JSON.stringify({ time: new Date().toISOString(), level, event, ...details }))
  }
  return {
    info: (event, details) => write('info', event, details),
    warn: (event, details) => write('warn', event, details),
    error: (event, details) => write('error', event, details),
  }
}

export function createLogger(logDir: string): Logger {
  mkdirSync(logDir, { recursive: true })
  const file = createWriteStream(join(logDir, 'app.log'), { flags: 'a' })
  file.on('error', (error) => console.error(`Cannot write the log file: ${error.message}`))

  return createLoggerWithSink((level, line) => {
    console[level](line)
    file.write(`${line}\n`)
  })
}

/** The parts of an unknown error that help diagnostics. Extra fields (query text, row values) are left out. */
export function describeError(error: unknown): LogDetails {
  if (!(error instanceof Error)) {
    return { errorName: typeof error }
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined
  return { errorName: error.name, errorCode: code, errorMessage: error.message, stack: error.stack }
}
