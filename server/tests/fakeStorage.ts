// An in-memory StorageClient for tests that upload. Signing links is delegated to the real client, which is local
// arithmetic and talks to nothing, so the links look exactly like production ones.
import type { StorageClient } from '../src/integrations/storage/storageClient.js'
import { testStorage } from './testApp.js'

export interface FakeStorage extends StorageClient {
  readonly objects: Map<string, { body: Uint8Array; contentType: string }>
  keys(): string[]
  /** Calls to putObject so far, successful or not. */
  readonly putCalls: number
  /** The n-th next putObject (1 = the very next one) fails; the others succeed. */
  failPutNumber(n: number): void
  /** Every putObject fails until clearFailures(). */
  failAllPuts(): void
  /** deleteObjects fails once. */
  failNextDelete(): void
  clearFailures(): void
}

export function createFakeStorage(): FakeStorage {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>()
  let putCalls = 0
  let failAt: number | null = null
  let failAll = false
  let failDelete = false

  return {
    objects,
    keys: () => [...objects.keys()].sort(),
    get putCalls() {
      return putCalls
    },
    failPutNumber(n) {
      failAt = putCalls + n
    },
    failAllPuts() {
      failAll = true
    },
    failNextDelete() {
      failDelete = true
    },
    clearFailures() {
      failAt = null
      failAll = false
      failDelete = false
    },
    putObject(key, body, contentType) {
      putCalls += 1
      if (failAll || failAt === putCalls) {
        return Promise.reject(new Error('storage unavailable (injected)'))
      }
      objects.set(key, { body: Uint8Array.from(body), contentType })
      return Promise.resolve()
    },
    getObject(key) {
      const found = objects.get(key)
      return found ? Promise.resolve(found.body) : Promise.reject(new Error(`NoSuchKey: ${key}`))
    },
    deleteObject(key) {
      objects.delete(key)
      return Promise.resolve()
    },
    deleteObjects(keys) {
      if (failDelete) {
        failDelete = false
        return Promise.reject(new Error('storage unavailable (injected)'))
      }
      for (const key of keys) objects.delete(key)
      return Promise.resolve()
    },
    presignGetUrl: (key, expiresInSeconds, signingDate) => testStorage.presignGetUrl(key, expiresInSeconds, signingDate),
    presignPutUrl: (key, contentType, expiresInSeconds) => testStorage.presignPutUrl(key, contentType, expiresInSeconds),
    destroy() {},
  }
}
