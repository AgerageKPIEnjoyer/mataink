// Sends the e-mail copies of new notifications (ТЗ 4.1.5).
import type { Job } from './scheduler.js'

export function createEmailJob(deliverPending: () => Promise<void>): Job {
  return { name: 'email_notifications', run: deliverPending }
}
