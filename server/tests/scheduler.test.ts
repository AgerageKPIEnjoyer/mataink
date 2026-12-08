// The timer of the background jobs, with a fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startJob } from '../src/jobs/scheduler.js'
import { createLoggerWithSink } from '../src/logger.js'

const lines: string[] = []
const logger = createLoggerWithSink((_level, line) => lines.push(line))

beforeEach(() => {
  lines.length = 0
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('startJob', () => {
  it('runs at once and then once per interval until it is stopped', async () => {
    const run = vi.fn(async () => undefined)
    const job = startJob({ name: 'test', run }, 1000, logger)
    expect(run).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(999)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)

    job.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('never starts a run while the previous one is still working', async () => {
    let finish: () => void = () => undefined
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const job = startJob({ name: 'slow', run }, 1000, logger)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(2)

    // Stopping during a run: it finishes and nothing follows.
    job.stop()
    finish()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('logs a failed run and tries again', async () => {
    const run = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('database is down')).mockResolvedValue()
    const job = startJob({ name: 'flaky', run }, 1000, logger)

    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(2)
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: 'job_failed', job: 'flaky', errorMessage: 'database is down' })
    job.stop()
  })
})
