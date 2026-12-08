// End-to-end checks against a running storage service:
//   docker compose up -d --wait storage
//   npm run test:storage
import { randomBytes, randomUUID } from 'node:crypto'
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { afterAll, describe, expect, it } from 'vitest'
import { loadStorageConfig } from '../src/config/storage.js'
import { createS3Client, createStorageClient } from '../src/integrations/storage/storageClient.js'

const config = loadStorageConfig()
const storage = createStorageClient(config)
const s3 = createS3Client(config)
const prefix = `itest/${randomUUID()}`
const createdKeys: string[] = []

function newKey(name: string): string {
  const key = `${prefix}/${name}`
  createdKeys.push(key)
  return key
}

async function readBytes(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer())
}

function objectUrl(key: string): string {
  return `${config.endpoint}/${config.bucket}/${key}`
}

afterAll(async () => {
  await Promise.all(createdKeys.map((key) => storage.deleteObject(key)))
  storage.destroy()
  s3.destroy()
})

describe('SDK requests', () => {
  it('puts and gets a small object', async () => {
    const key = newKey('small.bin')
    const body = randomBytes(1024)
    await storage.putObject(key, body, 'application/octet-stream')
    expect(Buffer.from(await storage.getObject(key)).equals(body)).toBe(true)
  })

  // 10 MB is the largest single image allowed by the ТЗ; it is also above the filer chunk size (4 MB).
  it('puts and gets a 10 MB object', async () => {
    const key = newKey('large.bin')
    const body = randomBytes(10 * 1024 * 1024)
    await storage.putObject(key, body, 'application/octet-stream')
    expect(Buffer.from(await storage.getObject(key)).equals(body)).toBe(true)
  })

  it('deletes an object', async () => {
    const key = newKey('deleted.bin')
    await storage.putObject(key, randomBytes(16), 'application/octet-stream')
    await storage.deleteObject(key)
    await expect(storage.getObject(key)).rejects.toMatchObject({ name: 'NoSuchKey' })
  })

  it('stores the content type that was given', async () => {
    const key = newKey('typed.png')
    await storage.putObject(key, randomBytes(64), 'image/png')
    const head = await s3.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }))
    expect(head.ContentType).toBe('image/png')
  })

  it('deletes many objects at once, ignores missing ones, and works for an empty list', async () => {
    const keys = [newKey('many/a.bin'), newKey('many/b.bin'), newKey('many/c.bin')]
    for (const key of keys) {
      await storage.putObject(key, randomBytes(16), 'application/octet-stream')
    }
    await storage.deleteObjects([...keys, `${prefix}/many/never-existed.bin`])
    for (const key of keys) {
      await expect(storage.getObject(key)).rejects.toMatchObject({ name: 'NoSuchKey' })
    }
    await expect(storage.deleteObjects([])).resolves.toBeUndefined()
  })

  it('deletes more than one batch (1000 keys per request)', async () => {
    const keys = Array.from({ length: 1005 }, (_, i) => `${prefix}/bulk/${i}`)
    await Promise.all(keys.slice(0, 5).map((key) => storage.putObject(key, randomBytes(8), 'application/octet-stream')))
    await storage.deleteObjects(keys)
    await expect(storage.getObject(keys[0]!)).rejects.toMatchObject({ name: 'NoSuchKey' })
    // Two batch requests to a real storage can take longer than Vitest's default 5 s.
  }, 30_000)

  it('refuses to delete with a wrong secret key', async () => {
    const intruder = createStorageClient({ ...config, secretKey: `${config.secretKey}-wrong` })
    await expect(intruder.deleteObjects([newKey('guarded.bin')])).rejects.toBeDefined()
    intruder.destroy()
  })

  it('rejects a wrong secret key', async () => {
    const intruder = createStorageClient({ ...config, secretKey: `${config.secretKey}-wrong` })
    await expect(intruder.putObject(newKey('intruder.bin'), randomBytes(8), 'image/png')).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    })
    intruder.destroy()
  })

  it('does not create a missing bucket on upload', async () => {
    const elsewhere = createStorageClient({ ...config, bucket: `missing-${randomUUID()}` })
    await expect(elsewhere.putObject('x', randomBytes(8), 'image/png')).rejects.toMatchObject({
      name: 'NoSuchBucket',
    })
    elsewhere.destroy()
  })
})

describe('anonymous requests', () => {
  it('cannot read, write, delete or list', async () => {
    const key = newKey('private.bin')
    await storage.putObject(key, randomBytes(32), 'application/octet-stream')

    const attempts = await Promise.all([
      fetch(objectUrl(key)),
      fetch(objectUrl(newKey('anonymous.bin')), { method: 'PUT', body: 'x' }),
      fetch(objectUrl(key), { method: 'DELETE' }),
      fetch(`${config.endpoint}/${config.bucket}?list-type=2`),
      fetch(`${config.endpoint}/`),
    ])

    expect(attempts.map((response) => response.status)).toEqual([403, 403, 403, 403, 403])
    expect((await storage.getObject(key)).length).toBe(32)
  })
})

describe('presigned GET', () => {
  const body = randomBytes(2048)

  async function upload(): Promise<string> {
    const key = newKey(`get-${randomUUID()}.png`)
    await storage.putObject(key, body, 'image/png')
    return key
  }

  it('downloads with a 15 minute link and no credentials', async () => {
    const url = await storage.presignGetUrl(await upload())
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900')

    const response = await fetch(url)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect((await readBytes(response)).equals(body)).toBe(true)
  })

  it('gives the same link on every call when the signing date is fixed, and the link works', async () => {
    const key = await upload()
    const signingDate = new Date(Date.now() - 5 * 60_000)

    const first = await storage.presignGetUrl(key, 900, signingDate)
    const second = await storage.presignGetUrl(key, 900, signingDate)

    expect(second).toBe(first)
    expect(new URL(first).searchParams.get('X-Amz-Expires')).toBe('900')
    const response = await fetch(first)
    expect(response.status).toBe(200)
    expect((await readBytes(response)).equals(body)).toBe(true)
  })

  it('expires 15 minutes after a fixed signing date, not after the call', async () => {
    const key = await upload()

    const stale = await storage.presignGetUrl(key, 900, new Date(Date.now() - 16 * 60_000))
    const fresh = await storage.presignGetUrl(key, 900, new Date(Date.now() - 14 * 60_000))

    expect((await fetch(stale)).status).toBe(403)
    expect((await fetch(fresh)).status).toBe(200)
  })

  // Back-dating the signature tests the 15 minute window without waiting for it.
  it.each([
    { ageMinutes: 14, status: 200 },
    { ageMinutes: 16, status: 403 },
  ])('answers $status for a 15 minute link signed $ageMinutes minutes ago', async ({ ageMinutes, status }) => {
    const command = new GetObjectCommand({ Bucket: config.bucket, Key: await upload() })
    const url = await getSignedUrl(s3, command, {
      expiresIn: 900,
      signingDate: new Date(Date.now() - ageMinutes * 60_000),
    })
    expect((await fetch(url)).status).toBe(status)
  })

  it('stops working once a short link expires in real time', async () => {
    const url = await storage.presignGetUrl(await upload(), 2)
    expect((await fetch(url)).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 3500))
    expect((await fetch(url)).status).toBe(403)
  }, 15_000)

  it('cannot be re-used for another key, a longer lifetime or another method', async () => {
    const url = await storage.presignGetUrl(await upload())

    const otherKey = new URL(url)
    otherKey.pathname = `/${config.bucket}/${await upload()}`
    const longer = new URL(url)
    longer.searchParams.set('X-Amz-Expires', '86400')

    expect((await fetch(otherKey)).status).toBe(403)
    expect((await fetch(longer)).status).toBe(403)
    expect((await fetch(url, { method: 'PUT', body: 'overwrite' })).status).toBe(403)
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(403)
  })
})

describe('presigned PUT', () => {
  it('uploads with no credentials', async () => {
    const key = newKey('uploaded.png')
    const body = randomBytes(5 * 1024 * 1024)
    const url = await storage.presignPutUrl(key, 'image/png')
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900')

    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body })
    expect(response.status).toBe(200)
    expect(Buffer.from(await storage.getObject(key)).equals(body)).toBe(true)
  })

  it('rejects a different content type', async () => {
    const url = await storage.presignPutUrl(newKey('wrong-type.png'), 'image/png')
    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: 'x' })
    expect(response.status).toBe(403)
  })

  it('cannot be used to write another key or to read', async () => {
    const url = await storage.presignPutUrl(newKey('target.png'), 'image/png')
    const otherKey = new URL(url)
    otherKey.pathname = `/${config.bucket}/${newKey('other.png')}`

    const write = await fetch(otherKey, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: 'x' })
    expect(write.status).toBe(403)
    expect((await fetch(url)).status).toBe(403)
  })

  it('answers a browser CORS preflight from the Vite dev server', async () => {
    const url = await storage.presignPutUrl(newKey('cors.png'), 'image/png')
    const response = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
    })
    expect(response.ok).toBe(true)
    expect(['*', 'http://localhost:5173']).toContain(response.headers.get('access-control-allow-origin'))
  })
})
