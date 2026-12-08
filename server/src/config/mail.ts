// E-mail copies of notifications (ТЗ 4.1.5). Off unless SMTP_HOST says where to send them.
export const DEFAULT_SENDER = 'MataInk <no-reply@mataink.local>'

export interface MailConfig {
  host: string
  port: number
  from: string
  jobIntervalSeconds: number
}

function readInteger(name: string, value: string | undefined, fallback: number, max: number): number {
  const number = Number(value?.trim() || fallback)
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}`)
  }
  return number
}

/** Null: no e-mail is sent. The other variables are looked at only when SMTP_HOST is set. */
export function loadMailConfig(env: NodeJS.ProcessEnv): MailConfig | null {
  const host = env.SMTP_HOST?.trim()
  if (!host) {
    return null
  }
  return {
    host,
    port: readInteger('SMTP_PORT', env.SMTP_PORT, 1025, 65535),
    from: env.SMTP_FROM?.trim() || DEFAULT_SENDER,
    jobIntervalSeconds: readInteger('MAIL_JOB_INTERVAL_SECONDS', env.MAIL_JOB_INTERVAL_SECONDS, 60, 3600),
  }
}
