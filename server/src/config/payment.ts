// Payment settings. PAYMENT_SANDBOX is the training-implementation mode (ТЗ 4.1.4-16): an emulated gateway whose
// payment results are triggered through the API itself. It is switched on only explicitly, never by NODE_ENV.
const SECRET_MIN_LENGTH = 32
// Marks the example secret from .env.example, which must never be used in production.
const DEV_SECRET_MARKER = 'dev-only'

export interface PaymentConfig {
  webhookSecret: string
  sandbox: boolean
  /** Where the sandbox gateway posts its webhooks: the address of this API. */
  webhookBaseUrl: string
}

function readSandboxFlag(value: string | undefined): boolean {
  const text = value?.trim()
  if (!text || text === 'false') {
    return false
  }
  if (text === 'true') {
    return true
  }
  throw new Error('PAYMENT_SANDBOX must be "true", "false" or empty')
}

function readBaseUrl(value: string | undefined, port: number): string {
  const text = value?.trim() || `http://localhost:${port}`
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new Error('PAYMENT_WEBHOOK_BASE_URL must be an http or https address')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

// Error messages name the variable, never its value.
export function loadPaymentConfig(env: NodeJS.ProcessEnv, port: number): PaymentConfig {
  const webhookSecret = env.PAYMENT_WEBHOOK_SECRET?.trim()
  if (!webhookSecret || webhookSecret.length < SECRET_MIN_LENGTH) {
    throw new Error(`PAYMENT_WEBHOOK_SECRET is required and must be at least ${SECRET_MIN_LENGTH} characters long`)
  }
  if (env.NODE_ENV === 'production' && webhookSecret.includes(DEV_SECRET_MARKER)) {
    throw new Error('PAYMENT_WEBHOOK_SECRET must not be the development example value in production')
  }
  return {
    webhookSecret,
    sandbox: readSandboxFlag(env.PAYMENT_SANDBOX),
    webhookBaseUrl: readBaseUrl(env.PAYMENT_WEBHOOK_BASE_URL, port),
  }
}
