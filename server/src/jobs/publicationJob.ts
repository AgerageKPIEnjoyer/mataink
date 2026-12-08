// Scheduled publication (ТЗ 4.1.3-13): an approved episode gets the status «Опубліковано» once its date has come.
import type { Logger } from '../logger.js'
import type { Job } from './scheduler.js'

export function createPublicationJob(publishDueEpisodes: () => Promise<number>, logger: Logger): Job {
  return {
    name: 'publish_scheduled_episodes',
    async run() {
      const published = await publishDueEpisodes()
      // Quiet when there was nothing to do: the job runs every minute.
      if (published > 0) {
        logger.info('episodes_published', { count: published })
      }
    },
  }
}
