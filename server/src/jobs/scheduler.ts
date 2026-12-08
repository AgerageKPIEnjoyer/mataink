// Background work inside the server process (CLAUDE.md, "Background jobs"). A job only says what to do; this file is
// the only one that decides when, so a queue could replace the timer without touching the jobs.
import { describeError } from '../logger.js'
import type { Logger } from '../logger.js'

export interface Job {
  name: string
  run(): Promise<void>
}

export interface RunningJob {
  /** No further runs are started. A run that is under way finishes. */
  stop(): void
}

/**
 * Runs the job now (to catch up after a restart) and then again `intervalMs` after each run has finished, so two runs
 * never overlap. A failed run is logged and the next one is tried as usual.
 */
export function startJob(job: Job, intervalMs: number, logger: Logger): RunningJob {
  let timer: NodeJS.Timeout | undefined
  let stopped = false

  async function tick(): Promise<void> {
    try {
      await job.run()
    } catch (error) {
      logger.error('job_failed', { job: job.name, ...describeError(error) })
    }
    if (!stopped) {
      timer = setTimeout(() => void tick(), intervalMs)
    }
  }

  void tick()
  return {
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
