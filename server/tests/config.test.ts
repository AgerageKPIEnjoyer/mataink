import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config/env.js'

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  JWT_SECRET: 'x'.repeat(40),
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(40),
}

describe('payment settings', () => {
  const secret = base.PAYMENT_WEBHOOK_SECRET

  it('require a webhook secret of at least 32 characters and never quote it', () => {
    expect(() => loadConfig({ ...base, PAYMENT_WEBHOOK_SECRET: undefined })).toThrow('PAYMENT_WEBHOOK_SECRET')
    expect(() => loadConfig({ ...base, PAYMENT_WEBHOOK_SECRET: 'short-secret' })).toThrow(
      /^PAYMENT_WEBHOOK_SECRET is required and must be at least 32 characters long$/,
    )
  })

  it('refuse the example secret in production only', () => {
    const example = { ...base, PAYMENT_WEBHOOK_SECRET: 'dev-only-payment-webhook-secret-change-me' }
    expect(loadConfig(example).payment.webhookSecret).toBe(example.PAYMENT_WEBHOOK_SECRET)
    expect(() => loadConfig({ ...example, NODE_ENV: 'production' })).toThrow('PAYMENT_WEBHOOK_SECRET')
  })

  it('switch the sandbox on only when asked explicitly, whatever NODE_ENV is', () => {
    expect(loadConfig(base).payment.sandbox).toBe(false)
    expect(loadConfig({ ...base, NODE_ENV: 'development' }).payment.sandbox).toBe(false)
    expect(loadConfig({ ...base, PAYMENT_SANDBOX: '' }).payment.sandbox).toBe(false)
    expect(loadConfig({ ...base, PAYMENT_SANDBOX: 'false' }).payment.sandbox).toBe(false)
    expect(loadConfig({ ...base, PAYMENT_SANDBOX: 'true', NODE_ENV: 'production' }).payment.sandbox).toBe(true)
    expect(() => loadConfig({ ...base, PAYMENT_SANDBOX: 'yes' })).toThrow('PAYMENT_SANDBOX')
  })

  it('point the sandbox webhooks at the API itself unless told otherwise', () => {
    expect(loadConfig({ ...base, PORT: '3100' }).payment).toEqual({
      webhookSecret: secret,
      sandbox: false,
      webhookBaseUrl: 'http://localhost:3100',
    })
    expect(loadConfig({ ...base, PAYMENT_WEBHOOK_BASE_URL: 'https://api.example.com/' }).payment.webhookBaseUrl).toBe(
      'https://api.example.com',
    )
    for (const value of ['not a url', 'ftp://example.com']) {
      expect(() => loadConfig({ ...base, PAYMENT_WEBHOOK_BASE_URL: value })).toThrow('PAYMENT_WEBHOOK_BASE_URL')
    }
  })
})

describe('COOKIE_SECURE', () => {
  it('follows NODE_ENV when empty', () => {
    expect(loadConfig(base).cookieSecure).toBe(false)
    expect(loadConfig({ ...base, COOKIE_SECURE: '', NODE_ENV: 'production' }).cookieSecure).toBe(true)
  })

  it('can be set explicitly either way', () => {
    expect(loadConfig({ ...base, COOKIE_SECURE: 'false', NODE_ENV: 'production' }).cookieSecure).toBe(false)
    expect(loadConfig({ ...base, COOKIE_SECURE: 'true' }).cookieSecure).toBe(true)
    expect(() => loadConfig({ ...base, COOKIE_SECURE: '0' })).toThrow('COOKIE_SECURE')
  })
})

describe('PUBLISH_JOB_INTERVAL_SECONDS', () => {
  it('is a minute unless set, and must be a sensible number of seconds', () => {
    expect(loadConfig(base).publishJobIntervalSeconds).toBe(60)
    expect(loadConfig({ ...base, PUBLISH_JOB_INTERVAL_SECONDS: ' 5 ' }).publishJobIntervalSeconds).toBe(5)
    for (const value of ['0', '-1', '1.5', '3601', 'often']) {
      expect(() => loadConfig({ ...base, PUBLISH_JOB_INTERVAL_SECONDS: value })).toThrow('PUBLISH_JOB_INTERVAL_SECONDS')
    }
  })
})

describe('PG_POOL_MAX', () => {
  it('defaults to 5 connections', () => {
    expect(loadConfig(base).dbPoolMax).toBe(5)
    expect(loadConfig({ ...base, PG_POOL_MAX: '' }).dbPoolMax).toBe(5)
  })

  it('can be set', () => {
    expect(loadConfig({ ...base, PG_POOL_MAX: '12' }).dbPoolMax).toBe(12)
  })

  it.each(['0', '-1', '51', '2.5', 'many'])('rejects %s', (value) => {
    expect(() => loadConfig({ ...base, PG_POOL_MAX: value })).toThrow('PG_POOL_MAX')
  })
})
