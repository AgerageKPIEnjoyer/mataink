// Offline checks: presigning does not contact the storage server.
import { describe, expect, it } from 'vitest'
import { loadStorageConfig } from '../src/config/storage.js'
import { createStorageClient } from '../src/integrations/storage/storageClient.js'

const env = {
  S3_ENDPOINT: 'http://storage.invalid:8333',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: 'test-access',
  S3_SECRET_KEY: 'test-secret',
  S3_BUCKET: 'test-bucket',
  S3_FORCE_PATH_STYLE: 'true',
}

describe('loadStorageConfig', () => {
  it('reads every value from the environment', () => {
    expect(loadStorageConfig(env)).toEqual({
      endpoint: env.S3_ENDPOINT,
      publicEndpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKey: env.S3_ACCESS_KEY,
      secretKey: env.S3_SECRET_KEY,
      bucket: env.S3_BUCKET,
      forcePathStyle: true,
    })
  })

  it.each(Object.keys(env))('fails when %s is missing', (name) => {
    expect(() => loadStorageConfig({ ...env, [name]: '' })).toThrow(`${name} is required`)
  })

  it('takes a separate public endpoint for signed links', () => {
    const config = loadStorageConfig({ ...env, S3_PUBLIC_ENDPOINT: ' http://localhost:8333 ' })
    expect(config.publicEndpoint).toBe('http://localhost:8333')
    expect(config.endpoint).toBe(env.S3_ENDPOINT)
  })

  it('rejects an ambiguous path-style flag', () => {
    expect(() => loadStorageConfig({ ...env, S3_FORCE_PATH_STYLE: 'yes' })).toThrow('S3_FORCE_PATH_STYLE')
  })
})

describe('presigned URLs', () => {
  const storage = createStorageClient(loadStorageConfig(env))

  it('default to 15 minutes and use path-style addressing', async () => {
    const url = new URL(await storage.presignGetUrl('a/b.png'))
    expect(url.host).toBe('storage.invalid:8333')
    expect(url.pathname).toBe('/test-bucket/a/b.png')
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
  })

  it('point at the public endpoint when one is set', async () => {
    const outside = createStorageClient(loadStorageConfig({ ...env, S3_PUBLIC_ENDPOINT: 'http://localhost:8333' }))
    for (const link of [await outside.presignGetUrl('a/b.png'), await outside.presignPutUrl('a/b.png', 'image/png')]) {
      const url = new URL(link)
      expect(url.origin).toBe('http://localhost:8333')
      expect(url.pathname).toBe('/test-bucket/a/b.png')
    }
    outside.destroy()
  })

  it('sign the content type of an upload and carry no body checksum', async () => {
    const url = new URL(await storage.presignPutUrl('a/b.png', 'image/png'))
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host')
    expect([...url.searchParams.keys()].filter((key) => key.toLowerCase().includes('checksum'))).toEqual([])
  })

  it.each([0, 901, 1.5])('refuse a lifetime of %s seconds', async (ttl) => {
    await expect(storage.presignGetUrl('a', ttl)).rejects.toThrow(RangeError)
    await expect(storage.presignPutUrl('a', 'image/png', ttl)).rejects.toThrow(RangeError)
  })
})
